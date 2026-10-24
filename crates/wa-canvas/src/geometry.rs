use crate::{invalid, number, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use wa_core::Object;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathPoint {
    pub id: String,
    #[serde(default)]
    pub order: f64,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub in_x: f64,
    #[serde(default)]
    pub in_y: f64,
    #[serde(default)]
    pub out_x: f64,
    #[serde(default)]
    pub out_y: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SvgSegment {
    MoveTo {
        x: f64,
        y: f64,
    },
    LineTo {
        x: f64,
        y: f64,
    },
    CurveTo {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        x: f64,
        y: f64,
    },
    Quadratic {
        x1: f64,
        y1: f64,
        x: f64,
        y: f64,
    },
    ClosePath,
}
impl SvgSegment {
    pub fn endpoint(&self) -> Option<Point> {
        match *self {
            Self::MoveTo { x, y }
            | Self::LineTo { x, y }
            | Self::CurveTo { x, y, .. }
            | Self::Quadratic { x, y, .. } => Some(Point { x, y }),
            Self::ClosePath => None,
        }
    }
}
/// Parse all contours as absolute editable segments with the vetted SVG parser.
/// H/V/S/T are expanded and elliptical arcs become cubic Bézier segments.
pub fn parse_path_segments(source: &str) -> Result<Vec<SvgSegment>> {
    if source.len() > 1_000_000 {
        return Err(invalid("SVG 경로는최대1MB입니다"));
    }
    let mut segments = Vec::new();
    for segment in svgtypes::SimplifyingPathParser::from(source) {
        if segments.len() >= 4096 {
            return Err(invalid(
                "구조편집은최대4096세그먼트입니다. 원문은보존하세요",
            ));
        }
        segments.push(
            match segment.map_err(|error| invalid(&format!("SVG 세그먼트오류: {error}")))? {
                svgtypes::SimplePathSegment::MoveTo { x, y } => SvgSegment::MoveTo { x, y },
                svgtypes::SimplePathSegment::LineTo { x, y } => SvgSegment::LineTo { x, y },
                svgtypes::SimplePathSegment::CurveTo {
                    x1,
                    y1,
                    x2,
                    y2,
                    x,
                    y,
                } => SvgSegment::CurveTo {
                    x1,
                    y1,
                    x2,
                    y2,
                    x,
                    y,
                },
                svgtypes::SimplePathSegment::Quadratic { x1, y1, x, y } => {
                    SvgSegment::Quadratic { x1, y1, x, y }
                }
                svgtypes::SimplePathSegment::ClosePath => SvgSegment::ClosePath,
            },
        );
    }
    if segments.is_empty() {
        return Err(invalid("빈SVG경로입니다"));
    }
    Ok(segments)
}
pub fn path_segments_svg(segments: &[SvgSegment]) -> Result<String> {
    if segments.is_empty()
        || segments.len() > 4096
        || !matches!(segments[0], SvgSegment::MoveTo { .. })
    {
        return Err(invalid("경로는MoveTo로시작하며최대4096세그먼트입니다"));
    }
    let mut source = String::new();
    for segment in segments {
        let values = match *segment {
            SvgSegment::MoveTo { x, y } | SvgSegment::LineTo { x, y } => vec![x, y],
            SvgSegment::CurveTo {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => vec![x1, y1, x2, y2, x, y],
            SvgSegment::Quadratic { x1, y1, x, y } => vec![x1, y1, x, y],
            SvgSegment::ClosePath => Vec::new(),
        };
        if values
            .iter()
            .any(|v| !v.is_finite() || v.abs() > 10_000_000.)
        {
            return Err(invalid("SVG 세그먼트좌표한도오류"));
        }
        let command = match segment {
            SvgSegment::MoveTo { .. } => "M",
            SvgSegment::LineTo { .. } => "L",
            SvgSegment::CurveTo { .. } => "C",
            SvgSegment::Quadratic { .. } => "Q",
            SvgSegment::ClosePath => "Z",
        };
        source.push_str(command);
        for value in values {
            source.push(' ');
            source.push_str(&value.to_string());
        }
        source.push(' ');
    }
    Ok(source.trim_end().into())
}
/// SVG/HTML affine transform: x'=a*x+c*y+e, y'=b*x+d*y+f.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Affine(pub [f64; 6]);
impl Default for Affine {
    fn default() -> Self {
        Self([1., 0., 0., 1., 0., 0.])
    }
}
impl Affine {
    pub fn translate(x: f64, y: f64) -> Self {
        Self([1., 0., 0., 1., x, y])
    }
    pub fn rotate(degrees: f64) -> Self {
        let (s, c) = degrees.to_radians().sin_cos();
        Self([c, s, -s, c, 0., 0.])
    }
    pub fn scale(x: f64, y: f64) -> Self {
        Self([x, 0., 0., y, 0., 0.])
    }
    pub fn then(self, next: Self) -> Self {
        let [a, b, c, d, e, f] = self.0;
        let [g, h, i, j, k, l] = next.0;
        Self([
            g * a + i * b,
            h * a + j * b,
            g * c + i * d,
            h * c + j * d,
            g * e + i * f + k,
            h * e + j * f + l,
        ])
    }
    pub fn point(self, p: Point) -> Point {
        let [a, b, c, d, e, f] = self.0;
        Point {
            x: a * p.x + c * p.y + e,
            y: b * p.x + d * p.y + f,
        }
    }
    pub fn inverse(self) -> Option<Self> {
        let [a, b, c, d, e, f] = self.0;
        let det = a * d - b * c;
        if !det.is_finite() || det.abs() < 1e-12 {
            return None;
        }
        Some(Self([
            d / det,
            -b / det,
            -c / det,
            a / det,
            (c * f - d * e) / det,
            (b * e - a * f) / det,
        ]))
    }
}

pub fn path_to_svg(data: &Value) -> Result<String> {
    let path = if data.get("design").is_some() {
        &data["design"]["path"]
    } else {
        data
    };
    if let Some(source) = path["pathD"].as_str() {
        if source.len() > 1_000_000 {
            return Err(invalid("SVG 경로 크기 제한 초과"));
        }
        for part in svgtypes::PathParser::from(source) {
            part.map_err(|_| invalid("SVG 경로 문법 오류; 원문을 보존했습니다"))?;
        }
        return Ok(source.into());
    }
    let Some(points) = path["points"].as_object() else {
        return Ok(String::new());
    };
    if points.len() > 8192 {
        return Err(invalid("경로는 최대 8192개 점입니다"));
    }
    let mut points: Vec<PathPoint> = points
        .values()
        .cloned()
        .map(serde_json::from_value)
        .collect::<std::result::Result<_, _>>()?;
    for point in &points {
        if ![
            point.x,
            point.y,
            point.in_x,
            point.in_y,
            point.out_x,
            point.out_y,
            point.order,
        ]
        .iter()
        .all(|n| n.is_finite() && n.abs() <= 10_000_000.)
        {
            return Err(invalid("경로 좌표 오류"));
        }
    }
    points.sort_by(|a, b| a.order.total_cmp(&b.order).then(a.id.cmp(&b.id)));
    let Some(first) = points.first() else {
        return Ok(String::new());
    };
    let segment = |a: &PathPoint, b: &PathPoint| {
        if a.out_x != 0. || a.out_y != 0. || b.in_x != 0. || b.in_y != 0. {
            format!(
                " C {} {} {} {} {} {}",
                a.x + a.out_x,
                a.y + a.out_y,
                b.x + b.in_x,
                b.y + b.in_y,
                b.x,
                b.y
            )
        } else {
            format!(" L {} {}", b.x, b.y)
        }
    };
    let mut out = format!("M {} {}", first.x, first.y);
    for pair in points.windows(2) {
        out.push_str(&segment(&pair[0], &pair[1]));
    }
    if path["closed"] == true {
        out.push_str(&segment(points.last().unwrap(), first));
        out.push_str(" Z");
    }
    Ok(out)
}
pub fn shape_path(shape: &str, width: f64, height: f64) -> Result<String> {
    if !width.is_finite() || !height.is_finite() || width <= 0. || height <= 0. {
        return Err(invalid("도형 크기 오류"));
    }
    let w = width;
    let h = height;
    Ok(match shape {
        "ellipse" | "circle" => format!(
            "M 0 {} A {} {} 0 1 0 {} {} A {} {} 0 1 0 0 {} Z",
            h / 2.,
            w / 2.,
            h / 2.,
            w,
            h / 2.,
            w / 2.,
            h / 2.,
            h / 2.
        ),
        "diamond" => format!(
            "M {} 0 L {} {} L {} {} L 0 {} Z",
            w / 2.,
            w,
            h / 2.,
            w / 2.,
            h,
            h / 2.
        ),
        "triangle" => format!("M {} 0 L {} {} L 0 {} Z", w / 2., w, h, h),
        "line" => format!("M 0 0 L {w} {h}"),
        "rectangle" | "rect" | "rounded-rectangle" | "" => format!("M 0 0 H {w} V {h} H 0 Z"),
        _ => return Err(invalid("지원하지 않는 도형입니다. 원문을 보존했습니다")),
    })
}
pub struct Connector {
    pub start: Point,
    pub end: Point,
    pub label: Point,
    pub path: String,
}
pub fn connector_geometry(object: &Object, objects: &[Object]) -> Connector {
    let from = objects
        .iter()
        .find(|v| Some(v.id.as_str()) == object.data["fromId"].as_str());
    let to = objects
        .iter()
        .find(|v| Some(v.id.as_str()) == object.data["toId"].as_str());
    let start = from
        .map(|v| Point {
            x: v.x + v.width,
            y: v.y + v.height / 2.,
        })
        .unwrap_or(Point {
            x: object.x,
            y: object.y,
        });
    let end = to
        .map(|v| Point {
            x: v.x,
            y: v.y + v.height / 2.,
        })
        .unwrap_or(Point {
            x: object.x + object.width,
            y: object.y + object.height,
        });
    let middle = (start.x + end.x) / 2.;
    Connector {
        start,
        end,
        label: Point {
            x: middle,
            y: (start.y + end.y) / 2. - 10.,
        },
        path: format!(
            "M{} {} C{} {},{} {},{} {}",
            start.x, start.y, middle, start.y, middle, end.y, end.x, end.y
        ),
    }
}
pub fn ink_object(input: &[Point], color: &str, width: f64, z: f64) -> Result<Object> {
    if !width.is_finite() || width <= 0. || width > 1000. {
        return Err(invalid("펜 두께 오류"));
    }
    let mut points: Vec<Point> = input
        .iter()
        .copied()
        .filter(|p| p.x.is_finite() && p.y.is_finite())
        .take(2048)
        .collect();
    if points.is_empty() {
        return Err(invalid("획 입력이 없습니다"));
    }
    if points.len() == 1 {
        points.push(points[0]);
    }
    let padding = 2f64.max(width / 2. + 1.);
    let left = points.iter().map(|p| p.x).fold(f64::INFINITY, f64::min) - padding;
    let top = points.iter().map(|p| p.y).fold(f64::INFINITY, f64::min) - padding;
    let right = points.iter().map(|p| p.x).fold(f64::NEG_INFINITY, f64::max);
    let bottom = points.iter().map(|p| p.y).fold(f64::NEG_INFINITY, f64::max);
    let map: serde_json::Map<String, Value> = points
        .iter()
        .enumerate()
        .map(|(i, p)| {
            (
                format!("p{i}"),
                json!({"id":format!("p{i}"),"order":i,"x":p.x-left,"y":p.y-top}),
            )
        })
        .collect();
    Ok(Object {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "path".into(),
        title: "직접 그린 획".into(),
        x: left,
        y: top,
        width: (right - left).max(1.) + padding,
        height: (bottom - top).max(1.) + padding,
        z,
        color: color.into(),
        parent_id: None,
        text: String::new(),
        content_version: 1,
        data: json!({"freehand":{"namespace":"workanything.freehand.v1","sampleCount":points.len(),"sampleSource":"native-pointer-events"},"design":{"path":{"closed":false,"points":map},"stroke":{"color":color,"width":width,"align":"center"}}}),
    })
}
pub(crate) fn rotation(data: &Value) -> f64 {
    number(&data["design"]["rotation"], 0.) + number(&data["rotation"], 0.)
}
