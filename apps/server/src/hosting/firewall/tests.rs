use super::*;
use crate::hosting::fake::FakeHost;

#[test]
fn chat_behind_a_proxy_needs_no_ports() {
    assert_eq!(required(false, None), []);
}

#[test]
fn a_full_server_needs_the_architecture_ports() {
    let rules: Vec<String> = required(true, Some(MediaPorts::default()))
        .iter()
        .map(ToString::to_string)
        .collect();
    assert_eq!(
        rules,
        [
            "443/tcp",
            "7881/tcp",
            "7882/udp",
            "3478/udp",
            "30000:40000/udp"
        ]
    );
}

#[test]
fn ufw_rules_carry_comments_and_never_enable_it() {
    let rules = required(true, None);
    let commands = commands(Firewall::Ufw { active: false }, &rules);
    assert_eq!(
        commands,
        vec![vec![
            "ufw",
            "allow",
            "443/tcp",
            "comment",
            "PartyCast: HTTPS, the realtime connection and voice signaling"
        ]]
    );
    assert!(commands.iter().flatten().all(|word| word != "enable"));
}

#[test]
fn firewalld_rules_are_permanent_then_reloaded() {
    let rules = required(false, Some(MediaPorts::default()));
    let commands = commands(Firewall::Firewalld, &rules);
    assert_eq!(commands.len(), rules.len() + 1);
    assert_eq!(
        commands[3],
        ["firewall-cmd", "--permanent", "--add-port=30000-40000/udp"]
    );
    assert_eq!(commands.last().unwrap(), &["firewall-cmd", "--reload"]);
    assert_eq!(
        super::commands(Firewall::Unmanaged, &rules),
        Vec::<Vec<String>>::new()
    );
}

#[test]
fn detects_ufw_and_its_state() {
    let host = FakeHost::root_with(&["ufw"]).answer("ufw status", "Status: active\n");
    assert_eq!(detect(&host), Firewall::Ufw { active: true });
    let host = FakeHost::root_with(&["ufw"]).answer("ufw status", "Status: inactive\n");
    assert_eq!(detect(&host), Firewall::Ufw { active: false });
    let host = FakeHost::root_with(&["firewall-cmd"]).answer("firewall-cmd --state", "running\n");
    assert_eq!(detect(&host), Firewall::Firewalld);
    let host = FakeHost::root_with(&["firewall-cmd"]).fail("firewall-cmd --state", "not running");
    assert_eq!(detect(&host), Firewall::Unmanaged);
}

#[test]
fn finds_rules_a_listing_lacks() {
    let rules = required(true, Some(MediaPorts::default()));
    let ufw = "Status: active\n\nTo                         Action      From\n\
               --                         ------      ----\n\
               443/tcp                    ALLOW       Anywhere\n\
               7882/udp                   DENY        Anywhere\n\
               30000:40000/udp            ALLOW       Anywhere\n";
    let missing: Vec<String> = missing(Firewall::Ufw { active: true }, ufw, &rules)
        .iter()
        .map(ToString::to_string)
        .collect();
    assert_eq!(missing, ["7881/tcp", "7882/udp", "3478/udp"]);
    let firewalld = "443/tcp 7881/tcp 7882/udp 3478/udp 30000-40000/udp\n";
    assert_eq!(super::missing(Firewall::Firewalld, firewalld, &rules), []);
}
