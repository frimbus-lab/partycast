//! Styled text whose layout its owner can read. GPUI's `StyledText` lays text out
//! and paints it but keeps no record a view can hit-test later, and it has no
//! selection of its own. This element hands the layout to a callback once it has
//! bounds, so a view can map pointer positions to text offsets (selection) and
//! offsets to positions (the composer's caret and the input method's candidate
//! window).

use gpui::{
    App, Bounds, Element, ElementId, GlobalElementId, InspectorElementId, LayoutId, Pixels,
    StyledText, TextLayout, Window,
};

/// Called with the laid-out text and its bounds, after layout or after painting.
pub type LayoutHook = Box<dyn FnOnce(&TextLayout, Bounds<Pixels>, &mut Window, &mut App)>;

/// A `StyledText` with hooks into its layout.
pub struct LaidOutText {
    text: StyledText,
    after_prepaint: Option<LayoutHook>,
    after_paint: Option<LayoutHook>,
}

impl LaidOutText {
    pub fn new(text: StyledText) -> Self {
        Self {
            text,
            after_prepaint: None,
            after_paint: None,
        }
    }

    /// Runs `hook` once the text has its bounds for this frame, before painting.
    pub fn after_prepaint(
        mut self,
        hook: impl FnOnce(&TextLayout, Bounds<Pixels>, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.after_prepaint = Some(Box::new(hook));
        self
    }

    /// Runs `hook` after the text is painted, to paint over it or register input.
    pub fn after_paint(
        mut self,
        hook: impl FnOnce(&TextLayout, Bounds<Pixels>, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.after_paint = Some(Box::new(hook));
        self
    }
}

impl Element for LaidOutText {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        self.text.request_layout(id, inspector_id, window, cx)
    }

    fn prepaint(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        state: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        self.text
            .prepaint(id, inspector_id, bounds, state, window, cx);
        if let Some(hook) = self.after_prepaint.take() {
            hook(self.text.layout(), bounds, window, cx);
        }
    }

    fn paint(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        state: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        self.text
            .paint(id, inspector_id, bounds, state, prepaint, window, cx);
        if let Some(hook) = self.after_paint.take() {
            hook(self.text.layout(), bounds, window, cx);
        }
    }
}
