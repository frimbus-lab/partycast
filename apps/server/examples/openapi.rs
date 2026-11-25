//! Prints the OpenAPI document; `mise run openapi:generate` writes it to
//! `docs/spec/openapi.json`.

fn main() -> Result<(), serde_json::Error> {
    println!(
        "{}",
        partycast_server::openapi::document().to_pretty_json()?
    );
    Ok(())
}
