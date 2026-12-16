//! Explicit X11 window registration/capture in Rust. Never captures a desktop/root window.
//! The selected application's lifetime remains with the user; detach only ends capture.
use crate::*;
use std::{
    collections::HashMap,
    sync::{OnceLock, Weak},
    time::{Duration, Instant},
};
#[derive(Clone)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
struct Target {
    window: u32,
    pid: u32,
    started: String,
}
struct Registration {
    host: Weak<runtime::Runtime>,
    owner: String,
    label: String,
    target: Target,
}
struct Session {
    host: Weak<runtime::Runtime>,
    canvas: String,
    project: String,
    object: String,
    owner: String,
    name: String,
    controller: String,
    shared: bool,
    label: String,
    target: Target,
    width: u16,
    height: u16,
    revision: u64,
    ended: bool,
    seen: Instant,
    frame: Option<(Instant, Value)>,
}
fn registrations() -> &'static Mutex<HashMap<String, Registration>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Registration>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn invalid() -> ApiError {
    ApiError::bad("NATIVE_INPUT", "명시한 창·입력 형식을 확인하세요")
}
fn unsupported() -> ApiError {
    ApiError::bad(
        "NATIVE_UNSUPPORTED",
        "외부 창은 명시 등록한 Linux X11 창을 지원합니다",
    )
}
#[cfg(target_os = "linux")]
fn ended() -> ApiError {
    ApiError::bad(
        "NATIVE_ENDED",
        "등록한 창이 종료되거나 다른 프로세스로 바뀌었습니다",
    )
}
fn id(value: &Value) -> ApiResult<String> {
    value
        .as_str()
        .filter(|v| {
            !v.is_empty()
                && v.len() <= 128
                && v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
        .map(str::to_owned)
        .ok_or_else(invalid)
}
pub fn available() -> bool {
    cfg!(target_os = "linux") && std::env::var_os("DISPLAY").is_some()
}
fn state(s: &Session, who: &Value, id: &str) -> Value {
    json!({"id":id,"objectId":s.object,"owner":s.owner,"ownerName":s.name,"controller":s.controller,"shared":s.shared,"canManage":who["id"]==s.owner&&who["operator"]==true,"canControl":who["id"]==s.controller&&who["editor"]==true&&!s.ended,"label":s.label,"width":s.width,"height":s.height,"revision":s.revision,"status":if s.ended{"ended"}else{"live"},"runtimeOnly":true})
}
pub fn revoke_canvas(app: &App, canvas: Option<&str>) {
    sessions().lock().unwrap().retain(|_, s| {
        !s.host
            .upgrade()
            .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
            || canvas.is_some_and(|c| s.canvas != c)
    });
    if canvas.is_none() {
        registrations().lock().unwrap().retain(|_, r| {
            !r.host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        });
    }
}
pub fn rpc(app: &App, input: Value) -> ApiResult<Value> {
    if !available() {
        return Err(unsupported());
    }
    let mut all = sessions().lock().unwrap();
    all.retain(|_, s| s.host.upgrade().is_some() && s.seen.elapsed() < Duration::from_secs(300));
    if input["action"] == "scope-inventory" {
        let values: Vec<_> = all
            .values()
            .filter(|s| {
                s.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
            })
            .map(|s| json!({"canvasId":s.canvas,"projectId":s.project,"sessions":1,"pending":0}))
            .collect();
        return Ok(json!({"scopes":values}));
    }
    if input["action"] == "scope-close" {
        let scopes = input["canvasIds"]
            .as_array()
            .filter(|v| v.len() <= 4)
            .ok_or_else(invalid)?;
        all.retain(|_, s| {
            !s.host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
                || !scopes.iter().any(|v| v == &s.canvas)
        });
        return Ok(json!({"ok":true}));
    }
    let who = &input["actor"];
    let user = match crate::device::scoped_personal_actor(&who["id"]) {
        Some(actor) => actor,
        None => id(&who["id"])?,
    };
    let canvas = id(&input["canvasId"])?;
    if matches!(input["action"].as_str(), Some("register" | "registrations")) {
        if who["operator"] != true || who["editor"] != true {
            return Err(ApiError::forbidden());
        }
        let mut entries = registrations().lock().unwrap();
        entries.retain(|_, r| r.host.upgrade().is_some());
        if input["action"] == "registrations" {
            let values: Vec<_> = entries
                .iter()
                .filter(|(_, r)| {
                    r.owner == user
                        && r.host
                            .upgrade()
                            .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
                })
                .map(|(id, r)| json!({"id":id,"label":r.label}))
                .collect();
            return Ok(json!({"registrations":values}));
        }
        if entries.len() >= 16 {
            return Err(ApiError::bad(
                "NATIVE_LIMIT",
                "미사용 창 등록은 최대 16개입니다",
            ));
        }
        let target = validate(&input)?;
        if entries.values().any(|r| r.target.window == target.window) {
            return Err(ApiError::bad("NATIVE_REGISTERED", "이미 등록한 창입니다"));
        }
        let label = input["label"]
            .as_str()
            .or_else(|| input["title"].as_str())
            .filter(|v| !v.trim().is_empty() && v.len() <= 500)
            .ok_or_else(invalid)?;
        let id = store::id();
        entries.insert(
            id.clone(),
            Registration {
                host: Arc::downgrade(&app.runtime),
                owner: user,
                label: label.chars().take(100).collect(),
                target,
            },
        );
        return Ok(json!({"id":id,"label":label.chars().take(100).collect::<String>()}));
    }
    if input["action"] == "list" {
        let mut values = Vec::new();
        for (id, s) in all.iter_mut().filter(|(_, s)| {
            s.canvas == canvas
                && (s.owner == user || s.shared)
                && s.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        }) {
            if alive(&s.target).is_err() {
                s.ended = true;
                s.controller = s.owner.clone();
            }
            values.push(state(s, who, id));
        }
        return Ok(json!({"sessions":values}));
    }
    if input["action"] == "create" {
        if who["operator"] != true || who["editor"] != true {
            return Err(ApiError::forbidden());
        }
        if all.len() >= 4 {
            return Err(ApiError::bad("NATIVE_LIMIT", "창 세션은 최대 4개입니다"));
        }
        let registration = id(&input["registrationId"])?;
        let mut entries = registrations().lock().unwrap();
        let r = entries
            .get(&registration)
            .filter(|r| {
                r.owner == user
                    && r.host
                        .upgrade()
                        .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
            })
            .ok_or_else(ApiError::forbidden)?;
        if all
            .values()
            .any(|s| !s.ended && s.target.window == r.target.window)
        {
            return Err(ApiError::bad(
                "NATIVE_IN_USE",
                "선택한 창은 이미 연결되어 있습니다",
            ));
        }
        let r = entries
            .remove(&registration)
            .ok_or_else(ApiError::not_found)?;
        drop(entries);
        let (width, height) = alive(&r.target)?;
        let s = Session {
            host: Arc::downgrade(&app.runtime),
            canvas,
            project: id(&input["projectId"])?,
            object: id(&input["objectId"])?,
            owner: user.clone(),
            name: who["name"]
                .as_str()
                .unwrap_or("참여자")
                .chars()
                .take(100)
                .collect(),
            controller: user,
            shared: false,
            label: r.label,
            target: r.target,
            width,
            height,
            revision: 0,
            ended: false,
            seen: Instant::now(),
            frame: None,
        };
        let id = store::id();
        let value = state(&s, who, &id);
        all.insert(id, s);
        return Ok(json!({"session":value}));
    }
    let session = id(&input["sessionId"])?;
    let s = all
        .get_mut(&session)
        .filter(|s| {
            s.canvas == canvas
                && s.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .ok_or_else(ApiError::not_found)?;
    if s.owner != user && !s.shared {
        return Err(ApiError::forbidden());
    }
    s.seen = Instant::now();
    match input["action"].as_str().unwrap_or("") {
        "delete" => {
            if s.owner != user || who["operator"] != true {
                return Err(ApiError::forbidden());
            }
            all.remove(&session);
            return Ok(json!({"ok":true}));
        }
        "state" => {
            if alive(&s.target).is_err() {
                s.ended = true;
                s.controller = s.owner.clone();
            }
            return Ok(json!({"session":state(s,who,&session)}));
        }
        "frame" => {
            if let Some((at, frame)) = &s.frame {
                if at.elapsed() < Duration::from_millis(500) {
                    return Ok(json!({"frame":frame}));
                }
            }
            let frame = capture(&s.target, "jpeg", s.revision)?;
            s.width = frame["width"].as_u64().unwrap() as u16;
            s.height = frame["height"].as_u64().unwrap() as u16;
            s.frame = Some((Instant::now(), frame.clone()));
            return Ok(json!({"frame":frame}));
        }
        "action" => {}
        _ => return Err(invalid()),
    }
    let op = &input["operation"];
    let kind = op["type"].as_str().unwrap_or("");
    if matches!(kind, "share" | "control") {
        if s.owner != user || who["operator"] != true {
            return Err(ApiError::forbidden());
        }
    } else if s.controller != user || who["editor"] != true {
        return Err(ApiError::forbidden());
    }
    match kind {
        "share" => {
            s.shared = op["shared"].as_bool().ok_or_else(invalid)?;
            if !s.shared {
                s.controller = s.owner.clone();
            }
        }
        "control" => {
            let target = id(&op["userId"])?;
            if !s.shared && target != s.owner {
                return Err(ApiError::forbidden());
            }
            s.controller = target;
        }
        "snapshot" => {
            return Ok(
                json!({"capture":capture(&s.target,"png",s.revision)?,"state":state(s,who,&session)}),
            )
        }
        _ => input_event(&s.target, op, s.width, s.height)?,
    }
    s.revision += 1;
    s.frame = None;
    Ok(json!({"state":state(s,who,&session)}))
}
#[cfg(not(target_os = "linux"))]
fn validate(_: &Value) -> ApiResult<Target> {
    Err(unsupported())
}
#[cfg(not(target_os = "linux"))]
fn alive(_: &Target) -> ApiResult<(u16, u16)> {
    Err(unsupported())
}
#[cfg(not(target_os = "linux"))]
fn capture(_: &Target, _: &str, _: u64) -> ApiResult<Value> {
    Err(unsupported())
}
#[cfg(not(target_os = "linux"))]
fn input_event(_: &Target, _: &Value, _: u16, _: u16) -> ApiResult<()> {
    Err(unsupported())
}

#[cfg(target_os = "linux")]
mod x11 {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use x11rb::{
        connection::Connection,
        protocol::xproto::{ConnectionExt, ImageFormat, ImageOrder, MapState},
        rust_connection::RustConnection,
    };
    fn connect() -> ApiResult<(RustConnection, usize)> {
        x11rb::connect(None).map_err(|_| unsupported())
    }
    fn property(c: &RustConnection, window: u32, name: &str, kind: &str) -> ApiResult<Vec<u8>> {
        let atom = c
            .intern_atom(false, name.as_bytes())
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?
            .atom;
        let kind = c
            .intern_atom(false, kind.as_bytes())
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?
            .atom;
        Ok(c.get_property(false, window, atom, kind, 0, 4096)
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?
            .value)
    }
    fn started(pid: u32) -> ApiResult<String> {
        let value = std::fs::read_to_string(format!("/proc/{pid}/stat")).map_err(|_| ended())?;
        let rest = value.rsplit_once(") ").ok_or_else(ended)?.1;
        rest.split_whitespace()
            .nth(19)
            .map(str::to_owned)
            .ok_or_else(ended)
    }
    fn identity(target: &Target, c: &RustConnection) -> ApiResult<()> {
        let bytes = property(c, target.window, "_NET_WM_PID", "CARDINAL")?;
        let pid = bytes
            .get(..4)
            .and_then(|v| v.try_into().ok())
            .map(u32::from_ne_bytes)
            .ok_or_else(ended)?;
        if pid != target.pid || started(pid)? != target.started {
            return Err(ended());
        }
        Ok(())
    }
    pub fn validate(v: &Value) -> ApiResult<Target> {
        if v["confirmation"] != "register-exact-window" {
            return Err(invalid());
        }
        let window = v["windowId"]
            .as_u64()
            .or_else(|| v["windowId"].as_str().and_then(|v| v.parse().ok()))
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| *v > 0)
            .ok_or_else(invalid)?;
        let pid = v["pid"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| *v > 0)
            .ok_or_else(invalid)?;
        let (c, screen) = connect()?;
        if window == c.setup().roots[screen].root {
            return Err(invalid());
        }
        let title = v["title"]
            .as_str()
            .filter(|v| !v.is_empty() && v.len() <= 500)
            .ok_or_else(invalid)?;
        // GetProperty succeeds with an empty value when an atom is absent.
        // Older X11 clients (including xterm) may provide only WM_NAME.
        let mut bytes = property(&c, window, "_NET_WM_NAME", "UTF8_STRING")?;
        if bytes.is_empty() {
            bytes = property(&c, window, "WM_NAME", "STRING")?;
        }
        if bytes != title.as_bytes() {
            return Err(invalid());
        }
        let t = Target {
            window,
            pid,
            started: started(pid)?,
        };
        identity(&t, &c)?;
        alive(&t)?;
        Ok(t)
    }
    pub fn alive(t: &Target) -> ApiResult<(u16, u16)> {
        let (c, _) = connect()?;
        identity(t, &c)?;
        let a = c
            .get_window_attributes(t.window)
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?;
        if a.map_state != MapState::VIEWABLE {
            return Err(ended());
        }
        let g = c
            .get_geometry(t.window)
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?;
        if g.width == 0 || g.height == 0 || g.width > 1920 || g.height > 1440 {
            return Err(ApiError::bad(
                "NATIVE_SIZE",
                "선택 창은 최대 1920×1440입니다",
            ));
        }
        Ok((g.width, g.height))
    }
    pub fn capture(t: &Target, format: &str, revision: u64) -> ApiResult<Value> {
        let (w, h) = alive(t)?;
        let (c, screen) = connect()?;
        identity(t, &c)?;
        let attrs = c
            .get_window_attributes(t.window)
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?;
        let data = c
            .get_image(ImageFormat::Z_PIXMAP, t.window, 0, 0, w, h, u32::MAX)
            .map_err(|_| ended())?
            .reply()
            .map_err(|_| ended())?;
        let setup = c.setup();
        let visual = setup.roots[screen]
            .allowed_depths
            .iter()
            .flat_map(|d| d.visuals.iter())
            .find(|v| v.visual_id == attrs.visual)
            .ok_or_else(ended)?;
        let pixel = setup
            .pixmap_formats
            .iter()
            .find(|p| p.depth == data.depth)
            .ok_or_else(ended)?;
        let bpp = usize::from(pixel.bits_per_pixel);
        if !matches!(bpp, 16 | 24 | 32) {
            return Err(unsupported());
        }
        let pad = usize::from(pixel.scanline_pad);
        let stride = (usize::from(w) * bpp).div_ceil(pad) * pad / 8;
        if data.data.len() < stride * usize::from(h) {
            return Err(ended());
        }
        let mut image = image::RgbImage::new(u32::from(w), u32::from(h));
        let channel = |pixel: u32, mask: u32| -> u8 {
            if mask == 0 {
                0
            } else {
                let shift = mask.trailing_zeros();
                (((pixel & mask) >> shift) * 255 / (mask >> shift)) as u8
            }
        };
        for y in 0..usize::from(h) {
            for x in 0..usize::from(w) {
                let offset = y * stride + x * bpp / 8;
                let mut value = 0u32;
                if setup.image_byte_order == ImageOrder::LSB_FIRST {
                    for i in 0..bpp / 8 {
                        value |= u32::from(data.data[offset + i]) << (i * 8);
                    }
                } else {
                    for i in 0..bpp / 8 {
                        value = (value << 8) | u32::from(data.data[offset + i]);
                    }
                }
                image.put_pixel(
                    x as u32,
                    y as u32,
                    image::Rgb([
                        channel(value, visual.red_mask),
                        channel(value, visual.green_mask),
                        channel(value, visual.blue_mask),
                    ]),
                );
            }
        }
        let mut bytes = std::io::Cursor::new(Vec::new());
        if format == "jpeg" {
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 70)
                .encode_image(&image)
                .map_err(|_| ended())?;
        } else {
            image::DynamicImage::ImageRgb8(image)
                .write_to(&mut bytes, image::ImageFormat::Png)
                .map_err(|_| ended())?;
        }
        let bytes = bytes.into_inner();
        if bytes.len() > 3 * 1024 * 1024 {
            return Err(ApiError::bad(
                "NATIVE_FRAME_LIMIT",
                "창 캡처 크기 제한 초과",
            ));
        }
        Ok(
            json!({"image":STANDARD.encode(bytes),"mime":if format=="jpeg"{"image/jpeg"}else{"image/png"},"width":w,"height":h,"revision":revision,"capturedAt":store::now()}),
        )
    }
    fn command(args: &[String]) -> ApiResult<String> {
        use std::{io::Read, process::Stdio};
        let mut child = std::process::Command::new("xdotool")
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| ApiError::bad("NATIVE_INPUT_TOOL", "xdotool을 설치하세요"))?;
        let at = Instant::now();
        loop {
            if child.try_wait().map_err(|_| ended())?.is_some() {
                break;
            }
            if at.elapsed() > Duration::from_secs(2) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(ended());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let mut output = String::new();
        if let Some(stdout) = child.stdout.take() {
            stdout
                .take(8192)
                .read_to_string(&mut output)
                .map_err(|_| ended())?;
        }
        if !child.wait().map_err(|_| ended())?.success() {
            return Err(ended());
        }
        Ok(output.trim().to_owned())
    }
    pub fn input_event(t: &Target, op: &Value, width: u16, height: u16) -> ApiResult<()> {
        let (w, h) = alive(t)?;
        if (w, h) != (width, height) {
            return Err(ApiError::bad(
                "NATIVE_RESIZED",
                "창 크기가 바뀌었습니다. 최신 프레임을 받은 뒤 입력하세요",
            ));
        }
        let window = t.window.to_string();
        command(&["windowactivate".into(), "--sync".into(), window.clone()])?;
        alive(t)?;
        if command(&["getactivewindow".into()])? != window {
            return Err(ApiError::bad(
                "NATIVE_FOCUS",
                "선택한 창이 입력 초점을 얻지 못했습니다",
            ));
        }
        let n = |key: &str, min: f64, max: f64| {
            op[key]
                .as_f64()
                .filter(|v| v.is_finite() && *v >= min && *v <= max)
                .ok_or_else(invalid)
        };
        let args = match op["type"].as_str().unwrap_or("") {
            "click" => vec![
                "mousemove".into(),
                "--window".into(),
                window,
                n("x", 0., f64::from(width) - 1.)?.round().to_string(),
                n("y", 0., f64::from(height) - 1.)?.round().to_string(),
                "click".into(),
                "1".into(),
            ],
            "text" => vec![
                "type".into(),
                "--clearmodifiers".into(),
                "--delay".into(),
                "0".into(),
                "--".into(),
                op["text"]
                    .as_str()
                    .filter(|v| v.len() <= 16384 && !v.contains('\0'))
                    .ok_or_else(invalid)?
                    .to_owned(),
            ],
            "key" => {
                let key = op["key"]
                    .as_str()
                    .filter(|v| {
                        !v.is_empty()
                            && v.len() <= 80
                            && v.bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'_')
                    })
                    .ok_or_else(invalid)?;
                vec![
                    "key".into(),
                    "--clearmodifiers".into(),
                    "--".into(),
                    key.into(),
                ]
            }
            "scroll" => {
                let delta = n("deltaY", -10000., 10000.)?;
                vec![
                    "click".into(),
                    "--repeat".into(),
                    ((delta.abs() / 100.).ceil() as u32)
                        .clamp(1, 20)
                        .to_string(),
                    if delta > 0. { "5".into() } else { "4".into() },
                ]
            }
            _ => return Err(invalid()),
        };
        alive(t)?;
        if command(&["getactivewindow".into()])? != t.window.to_string() {
            return Err(ended());
        }
        command(&args)?;
        Ok(())
    }
}
#[cfg(target_os = "linux")]
use x11::{alive, capture, input_event, validate};
