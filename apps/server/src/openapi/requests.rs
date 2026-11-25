//! Request bodies list only the enum values a server knows.

use std::collections::{BTreeMap, BTreeSet};

use utoipa::openapi::path::{Operation, PathItem};
use utoipa::openapi::schema::ArrayItems;
use utoipa::openapi::{OpenApi, RefOr, Schema};

/// Servers refuse enum values they do not know (`chat.md`: roles and channel
/// kinds a server does not know are a `bad_request`), so wherever a request
/// body refers to an open enum, directly or through nested objects, arrays
/// and unions, it gets the closed list instead. `closed` maps each open
/// enum's name to that list.
pub(super) fn close_enums(document: &mut OpenApi, closed: &BTreeMap<String, Schema>) {
    let mut pending = request_bodies(document);
    let mut done = BTreeSet::new();
    let schemas = &mut document.components.get_or_insert_default().schemas;
    while let Some(name) = pending.pop() {
        if !done.insert(name.clone()) || closed.contains_key(&name) {
            continue;
        }
        if let Some(schema) = schemas.get_mut(&name) {
            close(schema, closed, &mut pending);
        }
    }
}

/// Replaces references to open enums in `schema`, and queues the other
/// components it refers to.
fn close(schema: &mut RefOr<Schema>, closed: &BTreeMap<String, Schema>, pending: &mut Vec<String>) {
    let schema = match schema {
        RefOr::Ref(_) => {
            let name = component_name(schema).unwrap_or_default();
            match closed.get(&name) {
                Some(known) => *schema = RefOr::T(known.clone()),
                None => pending.push(name),
            }
            return;
        }
        RefOr::T(schema) => schema,
    };
    for inner in children(schema) {
        close(inner, closed, pending);
    }
}

/// The schemas directly inside `schema`.
pub(super) fn children(schema: &mut Schema) -> Vec<&mut RefOr<Schema>> {
    match schema {
        Schema::Object(object) => object.properties.values_mut().collect(),
        Schema::Array(array) => match &mut array.items {
            ArrayItems::RefOrSchema(items) => vec![items.as_mut()],
            ArrayItems::False => Vec::new(),
        },
        Schema::OneOf(union) => union.items.iter_mut().collect(),
        Schema::AnyOf(union) => union.items.iter_mut().collect(),
        Schema::AllOf(union) => union.items.iter_mut().collect(),
        _ => Vec::new(),
    }
}

/// The components that JSON request bodies refer to.
pub(super) fn request_bodies(document: &OpenApi) -> Vec<String> {
    let operations = document.paths.paths.values().flat_map(operations);
    operations
        .filter_map(|operation| match operation.request_body.as_ref()? {
            RefOr::T(body) => body.content.get("application/json"),
            RefOr::Ref(_) => None,
        })
        .filter_map(|content| match content {
            RefOr::T(content) => component_name(content.schema.as_ref()?),
            RefOr::Ref(_) => None,
        })
        .collect()
}

/// The operations of one path.
pub(super) fn operations(item: &PathItem) -> impl Iterator<Item = &Operation> {
    [&item.get, &item.put, &item.post, &item.delete, &item.patch]
        .into_iter()
        .flatten()
}

/// The component a `$ref` points to.
pub(super) fn component_name(schema: &RefOr<Schema>) -> Option<String> {
    let RefOr::Ref(reference) = schema else {
        return None;
    };
    let name = reference
        .ref_location
        .strip_prefix("#/components/schemas/")?;
    Some(name.to_owned())
}
