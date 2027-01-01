//! Canvas engine facade for OpenCode Dev's Canvas tab.
//!
//! A thin wasm-bindgen surface over `figcraft-engine` and `figcraft-render` (no `ui-egui`). Every
//! call returns a JSON envelope: `{ ok, result?, error?, status?, layers? }`. Rendered frames stay
//! in `frame()` as RGBA8 (premultiplied, as tiny-skia writes them).

use base64::Engine as _;
use figcraft_color::Color;
use figcraft_engine::{PointerEvent, PointerKind, Session};
use figcraft_render::{render_view, Options, View};
use serde_json::{json, Value};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct CanvasEngine {
    session: Session,
    frame: Vec<u8>,
}

fn layers_json(s: &Session) -> Value {
    let Ok(doc) = s.doc() else {
        return Value::Null;
    };
    let Ok(page) = s.page() else {
        return Value::Null;
    };
    let mut nodes = Vec::new();
    for id in doc.subtree(page) {
        let Some(n) = doc.node(id) else { continue };
        let kind = serde_json::to_value(&n.kind).unwrap_or(Value::Null);
        let ty = kind.get("type").and_then(|t| t.as_str()).unwrap_or("unknown").to_string();
        let bounds = doc.world_bounds(id).map(|r| json!({"x": r.x0, "y": r.y0, "w": r.x1 - r.x0, "h": r.y1 - r.y0}));
        nodes.push(json!({
            "id": id.0,
            "name": n.name,
            "type": ty,
            "parent": n.parent.map(|p| p.0),
            "children": n.children.iter().map(|c| c.0).collect::<Vec<_>>(),
            "visible": n.visible,
            "locked": n.locked,
            "bounds": bounds,
        }));
    }
    json!({"page": page.0, "name": doc.name, "nodes": nodes})
}

fn envelope(s: &Session, result: Value) -> String {
    json!({"ok": true, "result": result, "status": s.status(), "layers": layers_json(s)}).to_string()
}

fn fail(msg: impl std::fmt::Display) -> String {
    json!({"ok": false, "error": msg.to_string()}).to_string()
}

#[wasm_bindgen]
impl CanvasEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> CanvasEngine {
        CanvasEngine { session: Session::new(), frame: Vec::new() }
    }

    /// Open a `.figcraft` (or any supported) file from bytes under a display name.
    pub fn open(&mut self, name: &str, bytes: &[u8]) -> String {
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        match self.session.execute("file.open", &json!({"name": name, "data": data})) {
            Ok(r) => envelope(&self.session, r),
            Err(e) => fail(e),
        }
    }

    /// Run any figcraft engine command by id with JSON params (`""` or `"{}"` for none).
    pub fn command(&mut self, id: &str, params_json: &str) -> String {
        let params: Value = if params_json.trim().is_empty() {
            json!({})
        } else {
            match serde_json::from_str(params_json) {
                Ok(v) => v,
                Err(e) => return fail(format!("params json: {e}")),
            }
        };
        match self.session.execute(id, &params) {
            Ok(r) => envelope(&self.session, r),
            Err(e) => fail(e),
        }
    }

    /// Feed one pointer event. kind: 0 down, 1 move, 2 up, 3 hover, 4 double click.
    /// mods bitmask: 1 shift, 2 alt, 4 cmd, 8 ctrl, 16 space. `x`/`y` are page coordinates.
    pub fn pointer(&mut self, kind: u32, x: f64, y: f64, zoom: f64, mods: u32, sx: f64, sy: f64) -> String {
        let k = match kind {
            0 => PointerKind::Down,
            1 => PointerKind::Move,
            2 => PointerKind::Up,
            3 => PointerKind::Hover,
            4 => PointerKind::DoubleClick,
            _ => return fail("unknown pointer kind"),
        };
        let mut ev = PointerEvent::at(k, x, y, zoom);
        ev.shift = mods & 1 != 0;
        ev.alt = mods & 2 != 0;
        ev.cmd = mods & 4 != 0;
        ev.ctrl = mods & 8 != 0;
        ev.space = mods & 16 != 0;
        ev.sx = sx;
        ev.sy = sy;
        match self.session.pointer(&ev) {
            // Pointer moves are hot; the layer tree stays out of this envelope (status carries selection).
            Ok(()) => json!({"ok": true, "status": self.session.status()}).to_string(),
            Err(e) => fail(e),
        }
    }

    /// Run a command without the status/layer envelope (camera moves, viewport sync).
    pub fn light_command(&mut self, id: &str, params_json: &str) -> String {
        let params: Value = if params_json.trim().is_empty() {
            json!({})
        } else {
            match serde_json::from_str(params_json) {
                Ok(v) => v,
                Err(e) => return fail(format!("params json: {e}")),
            }
        };
        match self.session.execute(id, &params) {
            Ok(r) => json!({"ok": true, "result": r}).to_string(),
            Err(e) => fail(e),
        }
    }

    /// The active document's camera: `{cx, cy, zoom, vw, vh, ...}`.
    pub fn view(&mut self) -> String {
        match self.session.execute("view.get", &json!({})) {
            Ok(v) => json!({"ok": true, "view": v}).to_string(),
            Err(e) => fail(e),
        }
    }

    /// The active document's pages, without the layer tree.
    pub fn pages(&mut self) -> String {
        match self.session.execute("page.list", &json!({})) {
            Ok(v) => json!({"ok": true, "pages": v}).to_string(),
            Err(e) => fail(e),
        }
    }

    /// Byte offset of the last rendered frame inside wasm linear memory. Read it through the
    /// memory export immediately; any later wasm call can move it.
    pub fn frame_ptr(&self) -> u32 {
        self.frame.as_ptr() as u32
    }

    /// Byte length of the last rendered frame (width * height * 4).
    pub fn frame_len(&self) -> u32 {
        self.frame.len() as u32
    }

    /// Current engine status + full layer tree of the active page.
    pub fn status(&self) -> String {
        json!({
            "ok": true,
            "status": self.session.status(),
            "layers": layers_json(&self.session),
            "commandCount": figcraft_engine::all_commands().len(),
        })
        .to_string()
    }

    /// Render the active page into the frame buffer. `bg` is packed RGBA `0xRRGGBBAA`.
    pub fn render(&mut self, width: u32, height: u32, ox: f64, oy: f64, scale: f64, bg: u32) -> String {
        let pixels = (width as usize).saturating_mul(height as usize);
        if width == 0 || height == 0 || pixels > 4096 * 4096 || !scale.is_finite() || scale <= 0.0 {
            return fail("bad render size or scale");
        }
        let Ok(doc) = self.session.doc() else {
            return fail("no document");
        };
        let Ok(page) = self.session.page() else {
            return fail("no page");
        };
        let view = View { origin: (ox, oy), scale, width, height };
        // `bg == 0` renders a transparent backdrop so the host page's theme shows through.
        // Passing None here would fall back to the document page background, which is opaque.
        let color = if bg == 0 {
            Some(Color::from_rgba8(0, 0, 0, 0))
        } else {
            Some(Color::from_rgba8(
                ((bg >> 24) & 0xff) as u8,
                ((bg >> 16) & 0xff) as u8,
                ((bg >> 8) & 0xff) as u8,
                (bg & 0xff) as u8,
            ))
        };
        let opts = Options { background: color, lod: true, dark_sections: true, ..Default::default() };
        let Some(pix) = render_view(doc, page, &view, &opts) else {
            return fail("renderer returned no pixmap");
        };
        self.frame = pix.data().to_vec();
        json!({"ok": true, "width": pix.width(), "height": pix.height(), "bytes": self.frame.len()}).to_string()
    }

    /// The last rendered frame as RGBA8 bytes.
    pub fn frame(&self) -> Vec<u8> {
        self.frame.clone()
    }

    /// Load font bytes (TTF/OTF) into figcraft-text's database. Returns the families added.
    pub fn load_font(&mut self, bytes: &[u8]) -> String {
        let families = figcraft_text::load_font_bytes(bytes.to_vec());
        json!({"ok": true, "families": families}).to_string()
    }

    /// Serialize the active document to `.figcraft` bytes (base64 in `result.data`).
    pub fn save(&mut self) -> String {
        match self.session.execute("file.saveAs", &json!({"data": true})) {
            Ok(r) => envelope(&self.session, r),
            Err(e) => fail(e),
        }
    }

    /// Tell the engine its file is saved (after the bytes reached storage).
    pub fn mark_saved(&mut self) -> String {
        match self.session.execute("file.markSaved", &json!({})) {
            Ok(r) => envelope(&self.session, r),
            Err(e) => fail(e),
        }
    }

    pub fn command_ids(&self) -> String {
        let ids: Vec<&str> = figcraft_engine::all_commands().iter().map(|c| c.id).collect();
        json!({"ok": true, "commands": ids}).to_string()
    }
}

impl Default for CanvasEngine {
    fn default() -> Self {
        Self::new()
    }
}
