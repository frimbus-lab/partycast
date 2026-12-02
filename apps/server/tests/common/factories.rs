//! Factories for real members, channels and messages, created through the
//! API like a client would. Every field a test does not set is generated
//! from the protocol's proptest strategies, so a test states only what it
//! depends on. Set `PROPTEST_RNG_SEED` to replay the same values.

use axum::http::{Method, StatusCode};
use partycast_protocol::{Channel, ChannelKind, Message, Role, arbitrary};
use proptest::prelude::any;
use proptest::strategy::{Strategy, ValueTree};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::{Client, Device, Server, join};

impl Server {
    /// One value from `strategy`.
    pub fn generate<S: Strategy>(&self, strategy: S) -> S::Value {
        let mut runner = self.runner.lock().unwrap();
        let tree = strategy
            .new_tree(&mut runner)
            .expect("the strategy generates");
        tree.current()
    }

    /// A member with the `member` role, a generated nickname and a new device.
    pub fn new_member(&self) -> NewMember<'_> {
        NewMember {
            server: self,
            role: Role::Member,
            nickname: None,
            device: None,
        }
    }

    /// A text channel with a generated name, created by `admin`.
    pub fn new_channel<'a>(&'a self, admin: &'a Client) -> NewChannel<'a> {
        NewChannel {
            server: self,
            admin,
            name: None,
            kind: ChannelKind::Text,
        }
    }

    /// A message with generated content in the default channel, by `author`.
    pub fn new_message<'a>(&'a self, author: &'a Client) -> NewMessage<'a> {
        NewMessage {
            server: self,
            author,
            channel_id: 1,
            content: None,
            reply_to: None,
            mention_replied: None,
            silent: None,
            attachments: Vec::new(),
        }
    }

    /// Calls the API as `client`, expects `status`, and parses the body.
    async fn expect<T: DeserializeOwned>(
        &self,
        client: &Client,
        (method, path): (Method, &str),
        body: Value,
        status: StatusCode,
    ) -> T {
        let (actual, response) = self.act(client, method, path, body.clone()).await;
        assert_eq!(actual, status, "{path} with {body}: {response}");
        serde_json::from_value(response).expect("the response matches the protocol")
    }
}

pub struct NewMember<'a> {
    server: &'a Server,
    role: Role,
    nickname: Option<String>,
    device: Option<Device>,
}

impl NewMember<'_> {
    pub fn role(mut self, role: Role) -> Self {
        self.role = role;
        self
    }

    pub fn nickname(mut self, nickname: &str) -> Self {
        self.nickname = Some(nickname.to_owned());
        self
    }

    pub fn device(mut self, device: Device) -> Self {
        self.device = Some(device);
        self
    }

    /// Joins through a single-use host invitation and signs in. A generated
    /// nickname that another member's matches (ADR 0021) is generated again,
    /// and joins through the same invitation, which the refusal did not use:
    /// a test that lists invitations never finds one this left behind.
    pub async fn create(self) -> Client {
        let server = self.server;
        let device = self
            .device
            .unwrap_or_else(|| Device::from_seed(server, server.generate(any::<[u8; 32]>())));
        let code = server.invite(self.role, Some(1), None).await;
        loop {
            let nickname =
                (self.nickname.clone()).unwrap_or_else(|| server.generate(arbitrary::nickname()));
            let (status, session) = device.sign_in(server, join(&code, &nickname)).await;
            if status == StatusCode::CONFLICT && self.nickname.is_none() {
                continue;
            }
            assert_eq!(status, StatusCode::OK, "{nickname:?}: {session}");
            return Client {
                id: session["member"]["id"].as_u64().unwrap(),
                token: session["token"].as_str().unwrap().to_owned(),
                nickname,
            };
        }
    }
}

pub struct NewChannel<'a> {
    server: &'a Server,
    admin: &'a Client,
    name: Option<String>,
    kind: ChannelKind,
}

impl NewChannel<'_> {
    pub fn name(mut self, name: &str) -> Self {
        self.name = Some(name.to_owned());
        self
    }

    pub fn voice(mut self) -> Self {
        self.kind = ChannelKind::Voice;
        self
    }

    pub async fn create(self) -> Channel {
        let server = self.server;
        let name = self
            .name
            .unwrap_or_else(|| server.generate(arbitrary::channel_name()));
        let body = json!({ "name": name, "kind": self.kind });
        let request = (Method::POST, "/channels");
        server
            .expect(self.admin, request, body, StatusCode::CREATED)
            .await
    }
}

pub struct NewMessage<'a> {
    server: &'a Server,
    author: &'a Client,
    channel_id: u64,
    content: Option<String>,
    reply_to: Option<u64>,
    mention_replied: Option<bool>,
    silent: Option<bool>,
    attachments: Vec<u64>,
}

impl NewMessage<'_> {
    /// Sends the pending uploads `ids` with the message.
    pub fn attachments(mut self, ids: &[u64]) -> Self {
        self.attachments = ids.to_vec();
        self
    }

    pub fn channel(mut self, channel_id: u64) -> Self {
        self.channel_id = channel_id;
        self
    }

    pub fn content(mut self, content: &str) -> Self {
        self.content = Some(content.to_owned());
        self
    }

    pub fn reply_to(mut self, message_id: u64) -> Self {
        self.reply_to = Some(message_id);
        self
    }

    pub fn mention_replied(mut self, mention: bool) -> Self {
        self.mention_replied = Some(mention);
        self
    }

    pub fn silent(mut self, silent: bool) -> Self {
        self.silent = Some(silent);
        self
    }

    /// Sends the message, silent or not at random unless set. Members may
    /// send 10 at once before the rate limit applies; spread longer histories
    /// over several authors.
    pub async fn create(self) -> Message {
        let server = self.server;
        let content = self
            .content
            .unwrap_or_else(|| server.generate(arbitrary::content()));
        // Absent, false or true: none of them changes anything but the flag.
        let silent = self
            .silent
            .map_or_else(|| server.generate(any::<Option<bool>>()), Some);
        let mut body = json!({ "content": content });
        let optional = [
            ("replyTo", self.reply_to.map(Value::from)),
            ("mentionReplied", self.mention_replied.map(Value::from)),
            ("silent", silent.map(Value::from)),
        ];
        for (field, value) in optional {
            if let Some(value) = value {
                body[field] = value;
            }
        }
        if !self.attachments.is_empty() {
            body["attachments"] = json!(self.attachments);
        }
        let path = format!("/channels/{}/messages", self.channel_id);
        let request = (Method::POST, path.as_str());
        server
            .expect(self.author, request, body, StatusCode::CREATED)
            .await
    }
}
