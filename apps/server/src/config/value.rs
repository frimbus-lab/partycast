//! What the text of an environment variable means as a configuration value.
//!
//! A variable has no type, so the text decides: `true` is a boolean, `3` an
//! integer, `[invite, request]` a list, `{keep = 3}` a table, and anything
//! else is the text itself. Text that only looks like one of these, such as
//! `[half a list`, is also the text itself, so no value is ever an error
//! here. Strings inside a list or table need quotes only to hold a comma, a
//! bracket or a brace.
//!
//! This is the grammar of `figment`, which read these variables before, so
//! that a variable a host already set still means the same.

use toml::{Table, Value};

/// Lists and tables nested deeper than this are text.
const MAX_DEPTH: u8 = 32;

/// The value `text` stands for.
pub fn loose(text: &str) -> Value {
    let mut parser = Parser { rest: text };
    match parser.value(0) {
        Some(value) if parser.rest.is_empty() => value,
        _ => Value::String(text.to_owned()),
    }
}

struct Parser<'a> {
    rest: &'a str,
}

impl<'a> Parser<'a> {
    fn eat(&mut self, token: &str) -> bool {
        let rest = self.rest.strip_prefix(token);
        self.rest = rest.unwrap_or(self.rest);
        rest.is_some()
    }

    fn take_while(&mut self, mut keep: impl FnMut(char) -> bool) -> &'a str {
        let end = self.rest.find(|c| !keep(c)).unwrap_or(self.rest.len());
        let (taken, rest) = self.rest.split_at(end);
        self.rest = rest;
        taken
    }

    fn skip_whitespace(&mut self) {
        self.take_while(|c| c.is_ascii_whitespace());
    }

    fn value(&mut self, depth: u8) -> Option<Value> {
        self.skip_whitespace();
        let value = if self.eat("true") {
            Value::Boolean(true)
        } else if self.eat("false") {
            Value::Boolean(false)
        } else if self.rest.starts_with('{') {
            let entries = self.delimited(["{", "}"], depth, Self::entry)?;
            Value::Table(entries.into_iter().collect::<Table>())
        } else if self.rest.starts_with('[') {
            Value::Array(self.delimited(["[", "]"], depth, Self::value)?)
        } else if self.rest.starts_with('"') {
            Value::String(self.string()?)
        } else if self.eat("'") {
            Value::String(self.character()?.to_string())
        } else {
            bare(self.take_while(|c| !matches!(c, ',' | '{' | '}' | '[' | ']')))
        };
        self.skip_whitespace();
        Some(value)
    }

    /// Items between two brackets, separated by commas. A comma may follow
    /// the last one.
    fn delimited<T>(
        &mut self,
        [open, close]: [&str; 2],
        depth: u8,
        item: impl Fn(&mut Self, u8) -> Option<T>,
    ) -> Option<Vec<T>> {
        if depth == MAX_DEPTH || !self.eat(open) {
            return None;
        }
        let mut items = Vec::new();
        while !self.eat(close) {
            items.push(item(self, depth + 1)?);
            if !self.eat(",") {
                return self.eat(close).then_some(items);
            }
        }
        Some(items)
    }

    /// `key = value` in a table.
    fn entry(&mut self, depth: u8) -> Option<(String, Value)> {
        self.skip_whitespace();
        let key = if self.rest.starts_with('"') {
            self.string()?
        } else {
            let is_name = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
            let name = self.take_while(is_name);
            (!name.is_empty()).then(|| name.to_owned())?
        };
        self.skip_whitespace();
        self.eat("=").then_some(())?;
        Some((key, self.value(depth)?))
    }

    /// A string in double quotes, with TOML's escapes.
    fn string(&mut self) -> Option<String> {
        self.eat("\"").then_some(())?;
        let mut escaped = false;
        let inner = self.take_while(|c| {
            let ends = c == '"' && !escaped;
            escaped = c == '\\' && !escaped;
            !ends
        });
        self.eat("\"").then_some(())?;
        unescaped(inner)
    }

    /// One character in single quotes, after the opening quote.
    fn character(&mut self) -> Option<char> {
        let character = self.rest.chars().next()?;
        self.rest = &self.rest[character.len_utf8()..];
        self.eat("'").then_some(character)
    }
}

/// A value written without quotes: a number if it reads as one.
fn bare(text: &str) -> Value {
    let text = text.trim();
    if text.contains('.')
        && let Ok(float) = text.parse()
    {
        return Value::Float(float);
    }
    text.parse()
        .map_or_else(|_| Value::String(text.to_owned()), Value::Integer)
}

/// `text` with its escapes replaced, unless one is not an escape or `text`
/// holds a control character.
fn unescaped(text: &str) -> Option<String> {
    let mut unescaped = String::with_capacity(text.len());
    let mut characters = text.chars();
    while let Some(character) = characters.next() {
        let character = match character {
            '\\' => match characters.next()? {
                same @ ('"' | '\\') => same,
                'b' => '\u{8}',
                'f' => '\u{c}',
                'n' => '\n',
                'r' => '\r',
                't' => '\t',
                'u' => code_point(&mut characters, 4)?,
                'U' => code_point(&mut characters, 8)?,
                _ => return None,
            },
            '\t' => '\t',
            control if control < ' ' || control == '\u{7f}' => return None,
            other => other,
        };
        unescaped.push(character);
    }
    Some(unescaped)
}

/// The character that the next `digits` hexadecimal digits number.
fn code_point(characters: &mut std::str::Chars<'_>, digits: usize) -> Option<char> {
    let hex = characters.as_str().get(..digits)?;
    if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    *characters = characters.as_str()[digits..].chars();
    char::from_u32(u32::from_str_radix(hex, 16).ok()?)
}

#[cfg(test)]
mod tests;
