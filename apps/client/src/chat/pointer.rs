//! Selecting message text with the pointer, across messages, and clicking a link or
//! a hidden spoiler. GPUI's core has no selectable text outside an editor, so the
//! list keeps a record of the blocks it laid out in the last frame and maps the
//! pointer to a place in them; the selection itself is the core crate's.

use gpui::{
    Bounds, ClipboardItem, Context, DispatchPhase, Entity, IntoElement, MouseButton,
    MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, Styled, TextLayout, Window,
    canvas,
};
use partycast_client_core::chat::{Place, Selection, SpanKind};

use super::Conversation;
use super::keys::CopySelection;

/// A block of text the list laid out in the last frame, where it was drawn.
pub struct Painted {
    /// (message, block).
    pub place: (usize, usize),
    pub layout: TextLayout,
    pub bounds: Bounds<Pixels>,
}

/// What is under the pointer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Hit {
    pub place: Place,
    /// The pointer is over a block's area, not between or beside blocks.
    pub on_block: bool,
    /// The pointer is over a character, not past the end of a line.
    pub on_character: bool,
}

/// The place under `point` among `painted`: in the block under it, or else at the
/// end of the nearest block above it, or else at the start of the first block.
pub fn hit(painted: &[Painted], point: Point<Pixels>) -> Option<Hit> {
    let mut blocks: Vec<&Painted> = painted.iter().collect();
    blocks.sort_by_key(|block| block.place);
    let in_band =
        |block: &&&Painted| block.bounds.top() <= point.y && point.y <= block.bounds.bottom();
    if let Some(block) = blocks.iter().find(|block| block.bounds.contains(&point)) {
        return Some(at(block, point, true));
    }
    if let Some(block) = blocks.iter().find(in_band) {
        return Some(at(block, point, false));
    }
    let above = blocks
        .iter()
        .rev()
        .find(|block| block.bounds.bottom() < point.y);
    let (block, offset) = match above {
        Some(block) => (*block, block.layout.len()),
        None => (*blocks.first()?, 0),
    };
    Some(Hit {
        place: place(block, offset),
        on_block: false,
        on_character: false,
    })
}

fn at(block: &Painted, point: Point<Pixels>, on_block: bool) -> Hit {
    let found = block.layout.index_for_position(point);
    Hit {
        place: place(block, found.unwrap_or_else(|offset| offset)),
        on_block,
        on_character: on_block && found.is_ok(),
    }
}

fn place(block: &Painted, offset: usize) -> Place {
    Place {
        message: block.place.0,
        block: block.place.1,
        offset,
    }
}

/// An empty element that follows a drag anywhere in the window, not only over the
/// list, so a selection keeps growing when the pointer leaves the list's area.
pub fn tracker(entity: Entity<Conversation>) -> impl IntoElement {
    canvas(
        |_, _, _| {},
        move |_, (), window, _| listen(&entity, window),
    )
    .absolute()
    .size_0()
}

/// Follows the pointer anywhere in the window while a selection is being dragged.
fn listen(entity: &Entity<Conversation>, window: &mut Window) {
    let moving = entity.clone();
    window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
        if phase == DispatchPhase::Bubble && event.pressed_button == Some(MouseButton::Left) {
            moving.update(cx, |this, cx| this.pointer_moved(event.position, cx));
        }
    });
    let releasing = entity.clone();
    window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
        if phase == DispatchPhase::Bubble && event.button == MouseButton::Left {
            releasing.update(cx, |this, cx| this.pointer_up(event.position, cx));
        }
    });
}

impl Conversation {
    fn hit(&self, point: Point<Pixels>) -> Option<Hit> {
        hit(&self.painted.borrow(), point)
    }

    pub(super) fn pointer_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        window.focus(&self.focus, cx);
        let Some(hit) = self.hit(event.position).filter(|hit| hit.on_block) else {
            self.selection = None;
            self.dragging = false;
            cx.notify();
            return;
        };
        self.selection = Some(match self.selection {
            Some(selection) if event.modifiers.shift => Selection {
                head: hit.place,
                ..selection
            },
            _ => Selection::at(hit.place),
        });
        self.pressed = hit.on_character.then_some(hit.place);
        self.current = hit.place.message;
        self.dragging = true;
        cx.notify();
    }

    fn pointer_moved(&mut self, position: Point<Pixels>, cx: &mut Context<Self>) {
        if !self.dragging {
            return;
        }
        let head = self.hit(position).map(|hit| hit.place);
        if let (Some(selection), Some(head)) = (self.selection.as_mut(), head)
            && selection.head != head
        {
            selection.head = head;
            cx.notify();
        }
    }

    fn pointer_up(&mut self, position: Point<Pixels>, cx: &mut Context<Self>) {
        if !std::mem::take(&mut self.dragging) {
            return;
        }
        let released = self.hit(position).filter(|hit| hit.on_character);
        if let (Some(pressed), Some(released)) = (self.pressed.take(), released)
            && self.selection.is_some_and(|selection| selection.is_empty())
            && pressed == released.place
        {
            self.click(pressed, cx);
        }
    }

    /// A click on a hidden spoiler reveals it; on a link, opens it in the browser.
    fn click(&mut self, place: Place, cx: &mut Context<Self>) {
        let blocks = self.channel.blocks(place.message, &self.clock.times());
        let Some(span) = blocks
            .get(place.block)
            .and_then(|block| block.span_at(place.offset))
        else {
            return;
        };
        match (span.spoiler, &span.kind) {
            (Some(spoiler), _) if !spoiler.revealed => {
                self.channel.reveal(place.message, spoiler.index);
                cx.notify();
            }
            // The parser only makes links of `https://`; checked again before leaving.
            (_, SpanKind::Link { url }) if url.starts_with("https://") => cx.open_url(url),
            _ => {}
        }
    }

    pub(super) fn copy(&mut self, _: &CopySelection, _: &mut Window, cx: &mut Context<Self>) {
        let Some(selection) = self.selection.filter(|selection| !selection.is_empty()) else {
            return;
        };
        let text = self.channel.selected_text(&selection, &self.clock.times());
        cx.write_to_clipboard(ClipboardItem::new_string(text));
    }
}
