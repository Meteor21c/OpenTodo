// Use physical monitor bounds (including the Dock/taskbar) and the tray rect
// supplied by the OS. The capture panel follows the active display.
use tauri::{LogicalSize, Manager, PhysicalPosition, WebviewWindow};

pub fn fit(w: &WebviewWindow, requested: f64, center: bool, agenda: bool) {
    let anchor = if agenda {
        w.app_handle()
            .tray_by_id("meteor")
            .and_then(|t| t.rect().ok().flatten())
            .map(|r| {
                let pos = r.position.to_physical::<f64>(1.0);
                let size = r.size.to_physical::<f64>(1.0);
                (pos.x + size.width / 2., pos.y + size.height / 2.)
            })
    } else {
        None
    };
    let cursor = w.cursor_position().ok().map(|p| (p.x, p.y));
    let screen = anchor
        .or(cursor.filter(|_| center))
        .and_then(|(x, y)| w.monitor_from_point(x, y).ok().flatten())
        .or_else(|| w.current_monitor().ok().flatten());
    let width: f64 = if w.label() == "alert" { 430. } else { 590. };
    let Some(screen) = screen else {
        let _ = w.set_size(LogicalSize::new(width, requested.clamp(146., 690.)));
        let _ = w.center();
        return;
    };
    let scale = screen.scale_factor();
    let area = screen.work_area();
    let (left, top) = (area.position.x as f64, area.position.y as f64);
    let (sw, sh) = (area.size.width as f64, area.size.height as f64);
    let width = width.min((sw / scale - 16.).max(340.));
    let height = requested.clamp(146., (sh / scale - 24.).clamp(215., 720.));
    let _ = w.set_size(LogicalSize::new(width, height));
    let (ww, wh, pad) = (width * scale, height * scale, 8. * scale);
    let center_point = (left + (sw - ww) / 2., top + (sh - wh) / 2.);
    let (x, y) = if let Some((x, y)) = anchor {
        (
            x - ww / 2.,
            if y < top + sh / 2. {
                top + pad
            } else {
                top + sh - wh - pad
            },
        )
    } else if center {
        center_point
    } else {
        w.outer_position()
            .map(|p| (p.x as f64, p.y as f64))
            .unwrap_or(center_point)
    };
    let edge = |p: f64, start: f64, span: f64, length: f64| {
        p.clamp(start + pad, start + (span - length - pad).max(pad))
            .round() as i32
    };
    let _ = w.set_position(PhysicalPosition::new(
        edge(x, left, sw, ww),
        edge(y, top, sh, wh),
    ));
}
