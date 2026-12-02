use std::cell::Cell;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use super::*;
use crate::hosting::fake::FakeHost;
use crate::hosting::nat::Observation;
use crate::setup::prompt::{Scripted, Writer};
use crate::tls::x509::Validity;

struct FakeNetwork {
    public: Option<&'static str>,
    dns: &'static [&'static str],
}

impl Network for FakeNetwork {
    fn observe(&self) -> Option<Observation> {
        let public = self.public?;
        Some(Observation {
            local: format!("{public}:5000").parse().unwrap(),
            mapped: vec![format!("{public}:5000").parse().unwrap()],
        })
    }

    fn resolve(&self, _host: &str) -> anyhow::Result<Vec<IpAddr>> {
        anyhow::ensure!(!self.dns.is_empty(), "no such name");
        Ok(self.dns.iter().map(|ip| ip.parse().unwrap()).collect())
    }
}

#[derive(Default)]
struct FakeProbes {
    healthy: bool,
    certificate: bool,
    pauses: Cell<u32>,
}

impl Probes for FakeProbes {
    fn healthy(&self, _listen: SocketAddr) -> bool {
        self.healthy
    }

    fn certificate(&self, _address: SocketAddr, _host: &str) -> anyhow::Result<Validity> {
        anyhow::ensure!(self.certificate, "no certificate");
        Ok(Validity {
            not_before: 0,
            not_after: 1,
        })
    }

    fn pause(&self, _duration: Duration) {
        self.pauses.set(self.pauses.get() + 1);
    }
}

const LINK: &str = "https://chat.example.com/invite#abc";

fn fresh_ubuntu() -> FakeHost {
    FakeHost::root_with(&["ufw", "livekit-server", "systemd-analyze"])
        .fail("id -u partycast", "no such user")
        .answer("ufw status", "Status: active\n\n22/tcp ALLOW Anywhere\n")
        .answer(
            "runuser -u partycast -- /usr/local/bin/partycast-server --config /etc/partycast/partycast.toml invite create --role owner",
            &format!("{LINK}\n"),
        )
}

fn voice_args() -> SetupArgs {
    SetupArgs {
        voice: Some(true),
        backups: Some(true),
        ..args()
    }
}

fn args() -> SetupArgs {
    SetupArgs {
        yes: true,
        hostname: Some("chat.example.com".into()),
        server_name: Some("Friends".into()),
        ..SetupArgs::default()
    }
}

fn run(
    args: &SetupArgs,
    host: &FakeHost,
    network: &FakeNetwork,
    probes: &FakeProbes,
) -> (bool, String) {
    let machine = Machine {
        host,
        network,
        probes,
        binary: "/usr/local/bin/partycast-server".into(),
    };
    let mut out = Writer(Vec::new());
    let ok = run_on(args, &machine, &mut out).unwrap();
    (ok, String::from_utf8(out.0).unwrap())
}

/// What a fresh Ubuntu VPS gets, among other commands.
const FRESH_COMMANDS: [&str; 7] = [
    "useradd --system --user-group --home-dir /var/lib/partycast --no-create-home --shell /usr/sbin/nologin partycast",
    "install -d -m 0700 -o partycast -g partycast /var/lib/partycast",
    "ufw allow 443/tcp comment PartyCast: HTTPS, the realtime connection and voice signaling",
    "ufw allow 30000:40000/udp comment PartyCast: TURN relay allocations",
    "chown root:partycast /etc/partycast/backup-passphrase",
    "systemd-analyze verify /etc/systemd/system/partycast-server.service",
    "systemctl restart partycast-server",
];

fn public_vps() -> FakeNetwork {
    FakeNetwork {
        public: Some("203.0.113.5"),
        dns: &["203.0.113.5"],
    }
}

#[test]
fn unattended_setup_of_a_fresh_vps() {
    let host = fresh_ubuntu();
    let probes = FakeProbes {
        healthy: true,
        certificate: true,
        ..FakeProbes::default()
    };
    let (ok, out) = run(&args(), &host, &public_vps(), &probes);
    assert!(ok, "{out}");
    let commands = host.commands();
    for expected in FRESH_COMMANDS {
        assert!(
            commands.iter().any(|command| command == expected),
            "{expected} in {commands:#?}"
        );
    }
    assert_eq!(host.file(crate::hosting::CONFIG_FILE).unwrap().1, 0o640);
    assert!(host.file(crate::hosting::UNIT_FILE).is_some());
    assert!(out.contains(LINK) && out.contains('█'), "{out}");
    let passphrase = host.file(crate::hosting::PASSPHRASE_FILE).unwrap().0;
    assert!(
        !out.contains(passphrase.trim()),
        "unattended output never shows the passphrase"
    );
}

#[test]
fn a_second_run_changes_only_what_differs() {
    let host = fresh_ubuntu();
    let network = FakeNetwork {
        public: Some("203.0.113.5"),
        dns: &["203.0.113.5"],
    };
    let probes = FakeProbes {
        healthy: true,
        certificate: true,
        ..FakeProbes::default()
    };
    let only = SetupArgs {
        only: vec![Step::Backups, Step::Config],
        ..args()
    };
    run(&only, &host, &network, &probes);
    let written = host.commands().len();
    let (_, out) = run(&only, &host, &network, &probes);
    assert_eq!(host.commands().len(), written, "nothing new ran");
    assert!(
        out.contains("Keeping the backup passphrase") && out.contains("is up to date"),
        "{out}"
    );
}

#[test]
fn cgnat_and_missing_dns_are_explained_and_do_not_stop_setup() {
    let host = fresh_ubuntu();
    let network = FakeNetwork {
        public: None,
        dns: &[],
    };
    let probes = FakeProbes::default();
    let only = SetupArgs {
        only: vec![Step::Network, Step::Dns, Step::Health],
        ..args()
    };
    let (ok, out) = run(&only, &host, &network, &probes);
    assert!(ok, "checks that need attention are not failures");
    assert!(out.contains("No public STUN server answered"), "{out}");
    assert!(out.contains("does not resolve"), "{out}");
    assert!(out.contains("did not answer"), "{out}");
    assert!(probes.pauses.get() >= 30, "waited a minute for health");
}

#[test]
fn a_person_can_decline_each_change() {
    let (host, network, probes) = (fresh_ubuntu(), public_vps(), FakeProbes::default());
    let binary = "/usr/local/bin/partycast-server".into();
    let machine = Machine {
        host: &host,
        network: &network,
        probes: &probes,
        binary,
    };
    let mut prompter = Scripted::replying(&["acme", "-", "n", "n", "n"]);
    let only = SetupArgs {
        yes: false,
        only: vec![Step::User, Step::Firewall],
        ..voice_args()
    };
    assert!(run_on(&only, &machine, &mut prompter).unwrap());
    let changed =
        |command: &String| command.starts_with("useradd") || command.starts_with("ufw allow");
    assert!(
        !host.commands().iter().any(changed),
        "{:?}",
        host.commands()
    );
    assert!(prompter.transcript().contains("skipped by you"));
    assert!(
        prompter.transcript().contains("ufw allow 7882/udp"),
        "the manual steps are shown"
    );
}

#[test]
fn needs_root_unless_dry_run() {
    let host = FakeHost {
        root: false,
        ..fresh_ubuntu()
    };
    let network = FakeNetwork {
        public: None,
        dns: &[],
    };
    let probes = FakeProbes::default();
    let machine = Machine {
        host: &host,
        network: &network,
        probes: &probes,
        binary: PathBuf::new(),
    };
    assert!(run_on(&args(), &machine, &mut Writer(Vec::new())).is_err());
    let dry = SetupArgs {
        dry_run: true,
        ..args()
    };
    let (ok, out) = run(&dry, &host, &network, &probes);
    assert!(ok, "{out}");
    let changed = host.commands().iter().any(|command| {
        !["id", "stat", "ufw status"]
            .iter()
            .any(|read| command.starts_with(read))
    });
    assert!(!changed, "a dry run only reads: {:?}", host.commands());
}

#[test]
fn without_systemd_says_how_to_start_the_server() {
    let host = FakeHost {
        systemd: false,
        ..fresh_ubuntu()
    };
    let network = FakeNetwork {
        public: None,
        dns: &[],
    };
    let only = SetupArgs {
        only: vec![Step::Service],
        ..args()
    };
    let (_, out) = run(&only, &host, &network, &FakeProbes::default());
    assert!(out.contains("runuser -u partycast -- /usr/local/bin/partycast-server --config /etc/partycast/partycast.toml serve"), "{out}");
}

#[test]
fn printing_the_unit_changes_nothing_and_needs_no_root() {
    let host = FakeHost {
        root: false,
        ..fresh_ubuntu()
    };
    let network = FakeNetwork {
        public: None,
        dns: &[],
    };
    let print = SetupArgs {
        print_unit: true,
        ..args()
    };
    let (ok, _) = run(&print, &host, &network, &FakeProbes::default());
    assert!(ok);
    assert_eq!(host.commands(), Vec::<String>::new());
}
