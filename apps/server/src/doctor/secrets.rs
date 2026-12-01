//! The secrets a report must never contain, collected so that it can be
//! scrubbed of them in case an error message quoted one.

use std::path::Path;

use data_encoding::BASE64URL_NOPAD;
use figment::Provider;
use figment::providers::{Format, Toml};
use figment::value::Value;

/// Key names whose values are secrets.
const SECRET_WORDS: [&str; 4] = ["secret", "passphrase", "password", "token"];

fn is_secret_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    SECRET_WORDS.iter().any(|word| name.contains(word)) && !name.ends_with("_file")
}

/// Every secret value the configuration file at `path`, the `PARTYCAST_*`
/// environment and the data directory hold.
pub fn collect(path: Option<&Path>, data_dir: Option<&Path>) -> Vec<String> {
    let mut found = Vec::new();
    for (name, value) in std::env::vars() {
        if name == crate::archive::PASSPHRASE_FILE_ENV {
            found.extend(std::fs::read_to_string(value).ok());
        } else if name.starts_with("PARTYCAST_") && is_secret_name(&name) {
            found.push(value);
        }
    }
    if let Some(value) = path.and_then(|path| Toml::file_exact(path).data().ok()) {
        for dict in value.values() {
            walk(&Value::from(dict.clone()), &mut found);
        }
    }
    if let Some(data_dir) = data_dir
        && let Ok(seed) = std::fs::read(data_dir.join("keys").join("livekit.secret"))
    {
        found.push(BASE64URL_NOPAD.encode(&seed));
    }
    found
        .iter()
        .map(|secret| secret.trim().to_owned())
        .filter(|secret| !secret.is_empty())
        .collect()
}

/// Collects the values of secret keys in `value`, and the contents of the
/// passphrase files it names.
fn walk(value: &Value, found: &mut Vec<String>) {
    let Value::Dict(_, dict) = value else {
        return;
    };
    for (key, value) in dict {
        match value {
            Value::String(_, text) if is_secret_name(key) => found.push(text.clone()),
            Value::String(_, file) if key == "passphrase_file" => {
                found.extend(std::fs::read_to_string(file).ok());
            }
            Value::Dict(..) => walk(value, found),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_secrets_in_the_file_and_the_files_it_names() {
        let dir = tempfile::tempdir().unwrap();
        let passphrase = dir.path().join("passphrase");
        std::fs::write(&passphrase, "correct-horse-battery\n").unwrap();
        let config = dir.path().join("partycast.toml");
        let toml = format!(
            "origin = \"https://chat.example.com\"\n[backup]\npassphrase_file = \"{}\"\n\
             [livekit]\nmode = \"external\"\napi_key = \"server-a\"\napi_secret = \"s3cr3t-value\"\n",
            passphrase.display()
        );
        std::fs::write(&config, toml).unwrap();
        std::fs::create_dir_all(dir.path().join("keys")).unwrap();
        std::fs::write(dir.path().join("keys/livekit.secret"), [7_u8; 32]).unwrap();
        let found = collect(Some(&config), Some(dir.path()));
        assert!(found.contains(&"s3cr3t-value".to_owned()), "{found:?}");
        assert!(
            found.contains(&"correct-horse-battery".to_owned()),
            "{found:?}"
        );
        assert!(found.contains(&BASE64URL_NOPAD.encode(&[7_u8; 32])));
        assert!(
            !found.contains(&"server-a".to_owned()),
            "API keys are not secret"
        );
    }

    #[test]
    fn file_names_are_not_secrets() {
        assert!(is_secret_name("PARTYCAST_BACKUP_PASSPHRASE"));
        assert!(is_secret_name("webhook_api_secret"));
        assert!(!is_secret_name("PARTYCAST_BACKUP_PASSPHRASE_FILE"));
        assert!(!is_secret_name("api_key"));
    }
}
