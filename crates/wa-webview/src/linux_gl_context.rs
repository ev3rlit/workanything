//! Keep GTK/WebKit's current GL context out of the eframe parent's GLX boundary.
//! This is scoped to the calling UI thread and never changes renderer/AT-SPI policy.
use crate::HostError;
use std::{marker::PhantomData, rc::Rc, sync::OnceLock};
use x11_dl::{glx, xlib};

fn glx() -> Result<&'static glx::Glx, HostError> {
    static GLX: OnceLock<Option<glx::Glx>> = OnceLock::new();
    GLX.get_or_init(|| glx::Glx::open().ok())
        .as_ref()
        .ok_or(HostError::GraphicsContext)
}
struct Current {
    glx: &'static glx::Glx,
    display: *mut xlib::Display,
    context: glx::GLXContext,
    draw: glx::GLXDrawable,
    read: glx::GLXDrawable,
    restored: bool,
    _ui_thread: PhantomData<Rc<()>>,
}
impl Current {
    fn capture() -> Result<Self, HostError> {
        let glx = glx()?;
        // SAFETY: GLX current state is thread-local. We only retain borrowed
        // handles for the synchronous call; the parent stays alive throughout it.
        let state = unsafe {
            Self {
                glx,
                display: (glx.glXGetCurrentDisplay)(),
                context: (glx.glXGetCurrentContext)(),
                draw: (glx.glXGetCurrentDrawable)(),
                read: (glx.glXGetCurrentReadDrawable)(),
                restored: false,
                _ui_thread: PhantomData,
            }
        };
        if !state.context.is_null() && state.display.is_null() {
            return Err(HostError::GraphicsContext);
        }
        state.clear_current()?;
        Ok(state)
    }
    fn clear_current(&self) -> Result<(), HostError> {
        if gtk::is_initialized_main_thread() {
            // Clear GDK's own thread-local cache before restoring an external
            // GLX context, so later GTK paints cannot mistake it for their own.
            gtk::gdk::GLContext::clear_current();
        }
        // SAFETY: All handles are obtained from the current thread. A zero
        // drawable/context detaches only this thread's active GLX context.
        unsafe {
            if !(self.glx.glXGetCurrentContext)().is_null() {
                let display = (self.glx.glXGetCurrentDisplay)();
                if display.is_null()
                    || (self.glx.glXMakeContextCurrent)(display, 0, 0, std::ptr::null_mut()) == 0
                {
                    return Err(HostError::GraphicsContext);
                }
            }
        }
        Ok(())
    }
    fn restore(&mut self) -> Result<(), HostError> {
        self.clear_current()?;
        // SAFETY: The saved parent display/context/drawables remain live for
        // this synchronous UI call. The guard cannot leave its creating thread.
        unsafe {
            if !self.context.is_null()
                && (self.glx.glXMakeContextCurrent)(
                    self.display,
                    self.draw,
                    self.read,
                    self.context,
                ) == 0
            {
                return Err(HostError::GraphicsContext);
            }
            if (self.glx.glXGetCurrentContext)() != self.context
                || (!self.context.is_null()
                    && ((self.glx.glXGetCurrentDisplay)() != self.display
                        || (self.glx.glXGetCurrentDrawable)() != self.draw
                        || (self.glx.glXGetCurrentReadDrawable)() != self.read))
            {
                return Err(HostError::GraphicsContext);
            }
        }
        self.restored = true;
        Ok(())
    }
}
impl Drop for Current {
    fn drop(&mut self) {
        if !self.restored && self.restore().is_err() {
            eprintln!("WorkAnything: native graphics context restoration failed");
        }
    }
}
pub(super) fn with_context<T>(
    operation: impl FnOnce() -> Result<T, HostError>,
) -> Result<T, HostError> {
    let mut current = Current::capture()?;
    let result = operation();
    // Restoration failure takes precedence even when the content call failed.
    current.restore()?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_current_glx_context_stays_detached_on_success_and_content_failure() {
        let glx = glx().expect("Linux native graphics runtime");
        // No display/server is needed to inspect this test thread's current state.
        assert!(unsafe { (glx.glXGetCurrentContext)() }.is_null());
        with_context(|| {
            assert!(unsafe { (glx.glXGetCurrentContext)() }.is_null());
            Ok(())
        })
        .unwrap();
        assert!(matches!(
            with_context::<()>(|| Err(HostError::InvalidContent)),
            Err(HostError::InvalidContent)
        ));
        assert!(unsafe { (glx.glXGetCurrentContext)() }.is_null());
    }
}
