use std::collections::{BTreeSet, HashSet};

use utoipa::openapi::{OpenApi, RefOr, Schema};

use super::requests::{children, component_name, operations, request_bodies};
use super::{document, is_page};

#[test]
fn operation_ids_are_unique_and_errors_are_api_errors() {
    let document = document();
    let mut ids = HashSet::new();
    for (path, item) in &document.paths.paths {
        for operation in operations(item) {
            let id = operation.operation_id.clone().unwrap_or_default();
            assert!(ids.insert(id), "duplicate operation id on {path}");
            for (code, response) in &operation.responses.responses {
                // A page's 404 is a page too.
                let format = if is_page(operation) && code == "404" {
                    "text/html"
                } else {
                    "application/json"
                };
                let json = match response {
                    RefOr::Ref(_) => true,
                    RefOr::T(response) => response.content.contains_key(format),
                };
                // The upgrade rejections come from axum as plain text.
                let upgrade = path.ends_with("/realtime") || path.ends_with("/pairing/{slot}");
                let plain = upgrade && matches!(code.as_str(), "400" | "426");
                assert!(code.as_str() < "400" || json || plain, "{path} {code}");
            }
        }
    }
}

/// An open enum: any of a list of known values or any other string.
fn is_open_enum(schema: &Schema) -> bool {
    let Schema::AnyOf(union) = schema else {
        return false;
    };
    union.items.iter().any(|item| {
        matches!(item, RefOr::T(Schema::Object(other)) if other.enum_values.is_none()
            && other.properties.is_empty())
    })
}

/// Names of the open enums reachable from `schema`, through references,
/// properties, array items and unions.
fn open_enums_within(
    document: &OpenApi,
    schema: &RefOr<Schema>,
    seen: &mut BTreeSet<String>,
) -> Vec<String> {
    let schemas = &document.components.as_ref().unwrap().schemas;
    let mut schema = schema.clone();
    if let Some(name) = component_name(&schema) {
        if !seen.insert(name.clone()) {
            return Vec::new();
        }
        schema = schemas[&name].clone();
        if matches!(&schema, RefOr::T(inner) if is_open_enum(inner)) {
            return vec![name];
        }
    }
    let RefOr::T(mut schema) = schema else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for inner in children(&mut schema) {
        found.extend(open_enums_within(document, inner, seen));
    }
    found
}

#[test]
fn request_bodies_reach_no_open_enum() {
    let document = document();
    let bodies = request_bodies(&document);
    assert!(bodies.contains(&"UpdateMember".to_owned()), "{bodies:?}");
    for body in bodies {
        let reference = RefOr::Ref(utoipa::openapi::Ref::from_schema_name(&body));
        let reached = open_enums_within(&document, &reference, &mut BTreeSet::new());
        assert!(reached.is_empty(), "{body} reaches {reached:?}");
    }
    let schemas = &document.components.as_ref().unwrap().schemas;
    let RefOr::T(role) = &schemas["Role"] else {
        panic!("Role is inline");
    };
    assert!(is_open_enum(role), "responses still accept new roles");
}

#[test]
fn closed_copies_keep_their_description() {
    let document = serde_json::to_value(document()).unwrap();
    let role = &document["components"]["schemas"]["UpdateMember"]["properties"]["role"];
    assert_eq!(
        role["enum"],
        serde_json::json!(["owner", "admin", "moderator", "member", "newMember"])
    );
    assert!(
        role["description"]
            .as_str()
            .is_some_and(|text| !text.is_empty()),
        "{role}"
    );
}
