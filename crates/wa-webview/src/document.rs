use crate::{HostError, PluginState};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryAsset {
    pub path: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}
#[derive(Clone, Debug)]
pub struct PluginDocument {
    pub source: String,
    pub state: PluginState,
    pub assets: Vec<MemoryAsset>,
}
#[derive(Clone, Debug)]
pub enum Content {
    Remote { url: String, user_approved: bool },
    Html { html: String, user_approved: bool },
    Plugin(PluginDocument),
    Asset(MemoryAsset),
    Media(MemoryAsset),
}
impl Content {
    pub fn remote(url: impl Into<String>, user_approved: bool) -> Result<Self, HostError> {
        let content = Self::Remote {
            url: url.into(),
            user_approved,
        };
        content.validate()?;
        Ok(content)
    }
    pub fn html(html: impl Into<String>, user_approved: bool) -> Result<Self, HostError> {
        let content = Self::Html {
            html: html.into(),
            user_approved,
        };
        content.validate()?;
        Ok(content)
    }
    pub fn plugin(document: PluginDocument) -> Result<Self, HostError> {
        let content = Self::Plugin(document);
        content.validate()?;
        Ok(content)
    }
    pub fn asset(asset: MemoryAsset) -> Result<Self, HostError> {
        let content = Self::Asset(asset);
        content.validate()?;
        Ok(content)
    }
    pub fn media(asset: MemoryAsset) -> Result<Self, HostError> {
        let content = Self::Media(asset);
        content.validate()?;
        Ok(content)
    }
    pub(crate) fn validate(&self) -> Result<(), HostError> {
        match self {
            Self::Remote { url, user_approved } => {
                if !user_approved {
                    return Err(HostError::ApprovalRequired);
                }
                let value = url::Url::parse(url).map_err(|_| HostError::InvalidContent)?;
                if url.len() > 8192
                    || !["http", "https"].contains(&value.scheme())
                    || !value.username().is_empty()
                    || value.password().is_some()
                    || value.host_str().is_none()
                {
                    return Err(HostError::InvalidContent);
                }
            }
            Self::Html {
                html,
                user_approved,
            } => {
                if !user_approved {
                    return Err(HostError::ApprovalRequired);
                }
                if html.len() > 1024 * 1024 {
                    return Err(HostError::InvalidContent);
                }
            }
            Self::Plugin(plugin) => {
                if plugin.source.len() > 1024 * 1024
                    || plugin.state.host_api_version != 1
                    || plugin.assets.len() > 128
                    || serde_json::to_vec(&plugin.state)
                        .map_err(|_| HostError::InvalidContent)?
                        .len()
                        > 2 * 1024 * 1024
                {
                    return Err(HostError::InvalidContent);
                }
                let mut total = 0usize;
                for asset in &plugin.assets {
                    asset.validate()?;
                    total += asset.bytes.len();
                }
                if total > 16 * 1024 * 1024 {
                    return Err(HostError::InvalidContent);
                }
            }
            Self::Asset(asset) => asset.validate()?,
            Self::Media(asset) => {
                asset.validate()?;
                if !crate::media::supported(&asset.mime) {
                    return Err(HostError::InvalidContent);
                }
            }
        }
        Ok(())
    }
    pub(crate) fn plugin_document(&self) -> Option<&PluginDocument> {
        if let Self::Plugin(document) = self {
            Some(document)
        } else {
            None
        }
    }
    pub(crate) fn allowed_origin(&self) -> Option<String> {
        if let Self::Remote { url, .. } = self {
            url::Url::parse(url)
                .ok()
                .map(|u| u.origin().ascii_serialization())
        } else {
            None
        }
    }
}
impl MemoryAsset {
    fn validate(&self) -> Result<(), HostError> {
        let path = std::path::Path::new(&self.path);
        if self.path.is_empty()
            || self.path.len() > 255
            || path.is_absolute()
            || self.path.contains('\\')
            || self.path.split('/').any(|v| v == ".." || v.is_empty())
            || self.bytes.len() > 64 * 1024 * 1024
            || !matches!(
                self.mime.as_str(),
                "text/html"
                    | "text/plain"
                    | "text/css"
                    | "text/javascript"
                    | "application/javascript"
                    | "application/json"
                    | "application/pdf"
                    | "image/png"
                    | "image/jpeg"
                    | "image/webp"
                    | "image/gif"
                    | "image/svg+xml"
                    | "audio/mpeg"
                    | "audio/mp4"
                    | "audio/wav"
                    | "audio/ogg"
                    | "audio/webm"
                    | "audio/flac"
                    | "video/mp4"
                    | "video/webm"
                    | "video/ogg"
                    | "video/quicktime"
                    | "font/woff2"
            )
        {
            return Err(HostError::InvalidContent);
        }
        Ok(())
    }
}

fn packet(value: &impl Serialize) -> String {
    serde_json::to_string(value)
        .unwrap()
        .replace('<', "\\u003c")
}
fn wrapper(inner: &str, sdk: &str, network: bool) -> String {
    let policy = if network {
        "default-src 'none'; script-src 'unsafe-inline' https: http:; style-src 'unsafe-inline' https: http:; img-src data: blob: https: http:; font-src data: https: http:; media-src data: blob: https: http:; frame-src about:; connect-src https: http:; object-src 'none'; base-uri 'none'; form-action 'none'"
    } else {
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-src about:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
    };
    format!(
        r#"<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{policy}"><style>html,body{{margin:0;width:100%;height:100%;overflow:hidden}}iframe{{position:absolute;left:var(--wa-x,0);top:var(--wa-y,0);width:var(--wa-width,100%);height:var(--wa-height,100%);border:0}}</style><iframe id="renderer" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"></iframe><script>const child=document.getElementById('renderer');{sdk};child.srcdoc={};</script>"#,
        packet(&inner)
    )
}
pub(crate) fn html_document(source: &str) -> String {
    let policy="default-src 'none'; script-src 'unsafe-inline' https: http:; style-src 'unsafe-inline' https: http:; img-src data: blob: https: http:; font-src data: https: http:; media-src data: blob: https: http:; connect-src https: http:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    wrapper(
        &format!(
            r#"<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{policy}">{source}"#
        ),
        "",
        true,
    )
}
pub(crate) fn plugin_document(plugin: &PluginDocument, nonce: &str) -> String {
    let child_policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    let sdk = format!(
        r#"(()=>{{const nonce={},pending=new Map(),listeners=new Set();let sequence=0,current=null,resolveReady;const ready=new Promise(resolve=>resolveReady=resolve);const send=(method,body={{}})=>new Promise((resolve,reject)=>{{const requestId=String(++sequence),timer=setTimeout(()=>{{pending.delete(requestId);reject(Error('BRIDGE_TIMEOUT'))}},method==='device'?600000:45000);pending.set(requestId,{{resolve,reject,timer}});parent.postMessage({{waExtension:1,nonce,requestId,method,...body}},'*')}});addEventListener('message',event=>{{const m=event.data;if(event.source!==parent||event.origin!=='null'||!m||m.nonce!==nonce||m.waExtension!==1)return;if(m.method==='state'){{current=m.state;resolveReady(current);for(const callback of listeners){{try{{callback(current)}}catch{{}}}}}}else if(typeof m.requestId==='string'){{const p=pending.get(m.requestId);if(p){{pending.delete(m.requestId);clearTimeout(p.timer);m.ok?p.resolve(m.result):p.reject(Object.assign(Error(m.error?.message||'BRIDGE_ERROR'),{{code:m.error?.code}}))}}}}}});window.workAnything=Object.freeze({{apiVersion:1,ready,read:()=>send('read'),patch:(changes,expectedRevision)=>send('patch',{{changes,expectedRevision}}),asset:path=>send('asset',{{path}}),device:operation=>send('device',{{operation}}),onState:callback=>{{listeners.add(callback);if(current)callback(current);return()=>listeners.delete(callback)}}}});send('ready').catch(()=>{{}});}})();"#,
        packet(&nonce)
    );
    let inner = format!(
        r#"<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{child_policy}"><script>{sdk}</script>{}"#,
        plugin.source
    );
    let outer = format!(
        r#"const nonce={};window.__waNativeReceive=m=>{{if(m&&m.waExtension===1&&m.nonce===nonce)child.contentWindow.postMessage(m,'*')}};addEventListener('message',event=>{{const m=event.data;if(event.source!==child.contentWindow||event.origin!=='null'||!m||m.waExtension!==1||m.nonce!==nonce)return;let text;try{{text=JSON.stringify(m)}}catch{{return}}if(text.length<=65536)window.ipc.postMessage(text)}});child.addEventListener('load',()=>window.__waNativeReceive({{waExtension:1,nonce,method:'state',state:{}}}));"#,
        packet(&nonce),
        packet(&plugin.state)
    );
    wrapper(&inner, &outer, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_scheme_approval_and_credentials() {
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://secret:password@example.test",
            "data:text/html,x",
        ] {
            assert!(Content::remote(url, true).is_err());
        }
        assert!(Content::remote("http://localhost:3000", false).is_err());
        assert!(Content::remote("http://localhost:3000", true).is_ok());
    }
    #[test]
    fn html_sources_cannot_escape_opaque_wrapper() {
        let doc = html_document("</script><img src=x onerror=alert(1)>");
        assert!(doc.contains("sandbox=\"allow-scripts\""));
        assert!(doc.contains("\\u003c/script>"));
        assert!(doc.contains("referrerpolicy=\"no-referrer\""));
    }
    #[test]
    fn canonical_media_types_enter_only_the_typed_media_transport() {
        // Transport schema acceptance; decoder validity is covered by native fixtures.
        for mime in [
            "audio/mp4",
            "audio/flac",
            "audio/webm",
            "video/ogg",
            "video/quicktime",
        ] {
            assert!(Content::media(MemoryAsset {
                path: "media".into(),
                mime: mime.into(),
                bytes: vec![0],
            })
            .is_ok());
        }
        for mime in ["text/html", "image/svg+xml", "application/javascript"] {
            assert!(Content::media(MemoryAsset {
                path: "media".into(),
                mime: mime.into(),
                bytes: vec![0],
            })
            .is_err());
        }
    }
}
