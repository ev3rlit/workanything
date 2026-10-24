use crate::{invalid, number, Result};
use image::ImageEncoder;
use serde_json::Value;

#[derive(Clone, Copy, Debug)]
pub struct PaintVertex {
    pub x: f64,
    pub y: f64,
    pub rgba: [f64; 4],
}
pub fn color_rgba(source: &str, opacity: f64) -> Result<[f64; 4]> {
    let color = csscolorparser::parse(source)
        .map_err(|_| invalid("색을 해석할 수 없습니다. 원문을 보존했습니다"))?;
    Ok([
        color.r as f64,
        color.g as f64,
        color.b as f64,
        color.a as f64 * opacity.clamp(0., 1.),
    ])
}
fn points(mesh: &Value) -> Result<Vec<&Value>> {
    let rows = mesh["rows"]
        .as_u64()
        .ok_or_else(|| invalid("메시 행 오류"))? as usize;
    let columns = mesh["columns"]
        .as_u64()
        .ok_or_else(|| invalid("메시 열 오류"))? as usize;
    if !(2..=8).contains(&rows) || !(2..=8).contains(&columns) {
        return Err(invalid("메시는 2~8행·열 격자입니다"));
    }
    let mut points: Vec<_> = mesh["points"]
        .as_object()
        .ok_or_else(|| invalid("메시 점 누락"))?
        .values()
        .collect();
    if points.len() != rows * columns {
        return Err(invalid("메시 행·열과 점 수가 일치하지 않습니다"));
    }
    points.sort_by(|a, b| {
        number(&a["row"], -1.)
            .total_cmp(&number(&b["row"], -1.))
            .then(number(&a["column"], -1.).total_cmp(&number(&b["column"], -1.)))
    });
    for (i, point) in points.iter().enumerate() {
        if point["row"].as_u64() != Some((i / columns) as u64)
            || point["column"].as_u64() != Some((i % columns) as u64)
            || !["x", "y"].iter().all(|key| {
                point[key]
                    .as_f64()
                    .is_some_and(|v| v.is_finite() && (-50.0..=150.).contains(&v))
            })
        {
            return Err(invalid("메시 점 위치·격자 좌표 오류"));
        }
    }
    let cross = |a: &Value, b: &Value, c: &Value| {
        (number(&b["x"], 0.) - number(&a["x"], 0.)) * (number(&c["y"], 0.) - number(&a["y"], 0.))
            - (number(&b["y"], 0.) - number(&a["y"], 0.))
                * (number(&c["x"], 0.) - number(&a["x"], 0.))
    };
    for row in 0..rows - 1 {
        for column in 0..columns - 1 {
            let a = points[row * columns + column];
            let b = points[row * columns + column + 1];
            let c = points[(row + 1) * columns + column + 1];
            let d = points[(row + 1) * columns + column];
            if [
                cross(a, b, c),
                cross(b, c, d),
                cross(c, d, a),
                cross(d, a, b),
            ]
            .iter()
            .any(|value| *value <= 0.001)
            {
                return Err(invalid("메시 셀이 접히거나 교차했습니다"));
            }
        }
    }
    Ok(points)
}
pub fn mesh_triangles(mesh: &Value, steps: usize) -> Result<Vec<PaintVertex>> {
    let points = points(mesh)?;
    let rows = mesh["rows"].as_u64().unwrap() as usize;
    let columns = mesh["columns"].as_u64().unwrap() as usize;
    let steps = steps.clamp(2, 24);
    let colors: Vec<_> = points
        .iter()
        .map(|p| {
            color_rgba(
                p["color"].as_str().unwrap_or("#000000"),
                number(&p["opacity"], 1.),
            )
        })
        .collect::<Result<_>>()?;
    let sample = |indices: [usize; 4], u: f64, v: f64| {
        let weights = [(1. - u) * (1. - v), u * (1. - v), u * v, (1. - u) * v];
        let mut output = PaintVertex {
            x: 0.,
            y: 0.,
            rgba: [0.; 4],
        };
        for i in 0..4 {
            output.x += number(&points[indices[i]]["x"], 0.) / 100. * weights[i];
            output.y += number(&points[indices[i]]["y"], 0.) / 100. * weights[i];
            for channel in 0..4 {
                output.rgba[channel] += colors[indices[i]][channel] * weights[i];
            }
        }
        output
    };
    let mut out = Vec::with_capacity((rows - 1) * (columns - 1) * steps * steps * 6);
    for row in 0..rows - 1 {
        for column in 0..columns - 1 {
            let indices = [
                row * columns + column,
                row * columns + column + 1,
                (row + 1) * columns + column + 1,
                (row + 1) * columns + column,
            ];
            for y in 0..steps {
                for x in 0..steps {
                    let a = sample(indices, x as f64 / steps as f64, y as f64 / steps as f64);
                    let b = sample(
                        indices,
                        (x + 1) as f64 / steps as f64,
                        y as f64 / steps as f64,
                    );
                    let c = sample(
                        indices,
                        (x + 1) as f64 / steps as f64,
                        (y + 1) as f64 / steps as f64,
                    );
                    let d = sample(
                        indices,
                        x as f64 / steps as f64,
                        (y + 1) as f64 / steps as f64,
                    );
                    out.extend([a, b, c, a, c, d]);
                }
            }
        }
    }
    Ok(out)
}
fn stops(paint: &Value) -> Result<Vec<(f64, [f64; 4])>> {
    let mut stops: Vec<_> = paint["stops"]
        .as_object()
        .ok_or_else(|| invalid("그라디언트 색상점 누락"))?
        .values()
        .collect();
    stops.sort_by(|a, b| {
        number(&a["offset"], 0.)
            .total_cmp(&number(&b["offset"], 0.))
            .then(number(&a["order"], 0.).total_cmp(&number(&b["order"], 0.)))
    });
    if stops.is_empty() {
        return Err(invalid("그라디언트 색상점 누락"));
    }
    stops
        .into_iter()
        .map(|stop| {
            Ok((
                number(&stop["offset"], 0.).clamp(0., 1.),
                color_rgba(
                    stop["color"].as_str().unwrap_or("#000000"),
                    number(&stop["opacity"], 1.),
                )?,
            ))
        })
        .collect()
}
fn interpolate(stops: &[(f64, [f64; 4])], t: f64) -> [f64; 4] {
    let mut color = stops[0].1;
    for pair in stops.windows(2) {
        let weight = ((t - pair[0].0) / (pair[1].0 - pair[0].0).max(0.000001)).clamp(0., 1.);
        for (channel, value) in color.iter_mut().enumerate() {
            *value = *value * (1. - weight) + pair[1].1[channel] * weight;
        }
    }
    color
}
fn pixel(buffer: &mut [u8], index: usize, rgba: [f64; 4]) {
    for channel in 0..4 {
        buffer[index * 4 + channel] = (rgba[channel].clamp(0., 1.) * 255.).round() as u8;
    }
}
/// Unpremultiplied RGBA pixels for native textures; same stop/mesh contract as
/// the existing web worker. Paint opacity/blend is applied by the caller layer.
pub fn rasterize_paint(paint: &Value, width: u32, height: u32) -> Result<Vec<u8>> {
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 4_000_000 {
        return Err(invalid("paint 출력은 최대 400만 픽셀입니다"));
    }
    let mut buffer = vec![0; width as usize * height as usize * 4];
    let w = f64::from(width);
    let h = f64::from(height);
    let kind = paint["type"].as_str().unwrap_or("solid");
    if kind == "mesh" {
        let triangles = mesh_triangles(&paint["mesh"], 12)?;
        for triangle in triangles.chunks_exact(3) {
            let a = triangle[0];
            let b = triangle[1];
            let c = triangle[2];
            let det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
            if det.abs() < 1e-12 {
                continue;
            }
            let left = (a.x.min(b.x).min(c.x) * w).floor().max(0.) as u32;
            let right = (a.x.max(b.x).max(c.x) * w).ceil().clamp(0., w) as u32;
            let top = (a.y.min(b.y).min(c.y) * h).floor().max(0.) as u32;
            let bottom = (a.y.max(b.y).max(c.y) * h).ceil().clamp(0., h) as u32;
            for y in top..bottom {
                for x in left..right {
                    let px = (f64::from(x) + 0.5) / w;
                    let py = (f64::from(y) + 0.5) / h;
                    let u = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / det;
                    let v = ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / det;
                    let q = 1. - u - v;
                    if u >= -1e-9 && v >= -1e-9 && q >= -1e-9 {
                        pixel(
                            &mut buffer,
                            y as usize * width as usize + x as usize,
                            std::array::from_fn(|ch| {
                                a.rgba[ch] * u + b.rgba[ch] * v + c.rgba[ch] * q
                            }),
                        );
                    }
                }
            }
        }
        return Ok(buffer);
    }
    let solid = if kind == "solid" {
        Some(color_rgba(
            paint["color"].as_str().unwrap_or("#000000"),
            1.,
        )?)
    } else {
        None
    };
    if !["solid", "linear", "radial", "angular"].contains(&kind) {
        return Err(invalid(
            "이 paint는 전용 shader renderer가 필요합니다. 원문을 보존했습니다",
        ));
    }
    let stops = if solid.is_none() {
        stops(paint)?
    } else {
        Vec::new()
    };
    let cx = number(&paint["cx"], 50.) / 100.;
    let cy = number(&paint["cy"], 50.) / 100.;
    let angle = number(&paint["angle"], if kind == "linear" { 90. } else { 0. });
    for y in 0..height {
        for x in 0..width {
            let px = (f64::from(x) + 0.5) / w;
            let py = (f64::from(y) + 0.5) / h;
            let t = match kind {
                "angular" => {
                    let rx = (number(&paint["rx"], 50.) / 100.).max(0.0001);
                    let ry = (number(&paint["ry"], 50.) / 100.).max(0.0001);
                    (((py - cy) / ry).atan2((px - cx) / rx) / std::f64::consts::TAU + 0.25
                        - angle / 360.)
                        .rem_euclid(1.)
                }
                "linear" => {
                    let a = angle.to_radians();
                    let dx = a.sin();
                    let dy = -a.cos();
                    let length = ((w * dx).abs() + (h * dy).abs())
                        * number(&paint["length"], 100.).clamp(0., 1000.)
                        / 100.;
                    if length <= 1e-9 {
                        0.
                    } else {
                        0.5 + ((px - cx) * w * dx + (py - cy) * h * dy) / length
                    }
                }
                "radial" => {
                    let theta = -number(&paint["rotation"], 0.).to_radians();
                    let (s, c) = theta.sin_cos();
                    let dx = (px - cx) * w;
                    let dy = (py - cy) * h;
                    let rx = paint
                        .get("rx")
                        .map(|v| w * number(v, 50.).clamp(0., 1000.) / 100.)
                        .unwrap_or((cx * w).max(w - cx * w) * std::f64::consts::SQRT_2)
                        .max(0.00001);
                    let ry = paint
                        .get("ry")
                        .map(|v| h * number(v, 50.).clamp(0., 1000.) / 100.)
                        .unwrap_or((cy * h).max(h - cy * h) * std::f64::consts::SQRT_2)
                        .max(0.00001);
                    (((c * dx - s * dy) / rx).powi(2) + ((s * dx + c * dy) / ry).powi(2)).sqrt()
                }
                _ => 0.,
            };
            pixel(
                &mut buffer,
                y as usize * width as usize + x as usize,
                solid.unwrap_or_else(|| interpolate(&stops, t)),
            );
        }
    }
    Ok(buffer)
}
pub fn rasterize_paint_png(paint: &Value, width: u32, height: u32) -> Result<Vec<u8>> {
    let rgba = rasterize_paint(paint, width, height)?;
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(&rgba, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|_| invalid("paint PNG 인코딩 실패"))?;
    Ok(png)
}
