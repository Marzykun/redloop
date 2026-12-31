//! All decoration goes to stderr. A single future draws and erases its own
//! line, so it can never repaint over the answer or an approval prompt.
use std::{
    env,
    io::{self, IsTerminal, Write},
    time::{Duration, Instant},
};
use tokio::time::{self, Interval, MissedTickBehavior};

const CLEAR: &str = "\r\x1b[2K";
const ACCENT: &str = "\x1b[38;2;72;205;187m";
const RESET: &str = "\x1b[0m";

pub fn interactive() -> bool {
    io::stdin().is_terminal() && io::stdout().is_terminal() && io::stderr().is_terminal()
}

pub struct Ui {
    tty: bool,
    motion: bool,
    #[cfg(windows)]
    _console: Option<windows::Console>,
}

impl Ui {
    pub fn new(plain: bool) -> Self {
        let tty = interactive();
        let enabled = tty
            && !plain
            && env::var_os("NO_COLOR").is_none()
            && env::var_os("REDLOOP_NO_MOTION").is_none()
            && !matches!(env::var("TERM").as_deref(), Ok("dumb"));
        #[cfg(windows)]
        let console = enabled.then(windows::Console::enable).flatten();
        Self {
            tty,
            #[cfg(windows)]
            motion: console.is_some(),
            #[cfg(windows)]
            _console: console,
            #[cfg(not(windows))]
            motion: enabled
                && env::var("COLUMNS")
                    .ok()
                    .and_then(|n| n.parse::<usize>().ok())
                    .unwrap_or(80)
                    >= 36,
        }
    }

    pub fn welcome(&self, model: &str, tools: usize) {
        if self.tty {
            let (color, reset) = if self.motion {
                (ACCENT, RESET)
            } else {
                ("", "")
            };
            eprintln!("{color}redloop{reset}  /  {model}  /  {tools} tools");
            eprintln!("/help for commands    /exit to quit\n");
        }
    }

    pub fn prompt(&self) -> &'static str {
        if self.motion {
            "\x1b[38;2;72;205;187m❯\x1b[0m "
        } else {
            "redloop> "
        }
    }

    pub fn activity(&self, label: &'static str) -> Activity {
        let timer = self.motion.then(|| {
            // Skip the animation entirely for fast responses. Never replay missed frames.
            let mut t = time::interval_at(
                time::Instant::now() + Duration::from_millis(120),
                Duration::from_millis(33),
            );
            t.set_missed_tick_behavior(MissedTickBehavior::Skip);
            t
        });
        Activity {
            timer,
            label,
            start: Instant::now(),
            drawn: false,
            tty: self.tty,
            thinking: false,
        }
    }
}

pub struct Activity {
    timer: Option<Interval>,
    label: &'static str,
    start: Instant,
    drawn: bool,
    tty: bool,
    thinking: bool,
}

impl Activity {
    pub fn thinking(&mut self) {
        self.label = "Thinking";
        self.thinking = true;
    }

    pub fn preparing_tool(&mut self) {
        self.label = "Preparing tool";
    }

    pub async fn wait<F: Future>(&mut self, job: F) -> F::Output {
        let Some(timer) = &mut self.timer else {
            return job.await;
        };
        tokio::pin!(job);
        loop {
            tokio::select! {
                biased;
                result = &mut job => return result,
                _ = timer.tick() => {
                    let line = frame(self.label, self.start.elapsed().as_secs_f32());
                    let _ = io::stderr().lock().write_all(line.as_bytes());
                    self.drawn = true;
                }
            }
        }
    }

    pub fn finish(&mut self) {
        self.clear();
        if self.tty && self.thinking {
            // This is elapsed request time, not a guessed model reasoning duration.
            eprintln!(
                "  Thinking complete  ·  {:.1}s elapsed",
                self.start.elapsed().as_secs_f32()
            );
        }
        self.thinking = false;
    }

    fn clear(&mut self) {
        self.timer = None;
        if self.drawn {
            eprint!("{CLEAR}");
            self.drawn = false;
        }
    }
}

impl Drop for Activity {
    fn drop(&mut self) {
        self.clear();
    }
}

fn frame(label: &str, seconds: f32) -> String {
    use std::fmt::Write;
    // Ease in and out at both ends. Color interpolation moves the highlight
    // continuously between cells without changing the line's width.
    let center = 4.5 - 4.5 * (seconds * std::f32::consts::PI / 1.25).cos();
    let mut line = String::with_capacity(280);
    line.push('\r');
    for cell in 0..10 {
        let distance = (cell as f32 - center).abs();
        let glow = (1.0 - distance / 3.2).max(0.0).powi(2);
        let color = |base: f32, rise: f32| (base + rise * glow).round() as u8;
        let (r, g, b) = (color(55., 76.), color(87., 162.), color(105., 118.));
        let _ = write!(line, "\x1b[38;2;{r};{g};{b}m━");
    }
    let _ = write!(line, "{RESET}  {label}  {seconds:4.1}s\x1b[K");
    line
}

#[cfg(windows)]
mod windows {
    use windows_sys::Win32::{
        System::Console::*,
        UI::WindowsAndMessaging::{SPI_GETCLIENTAREAANIMATION, SystemParametersInfoW},
    };

    pub struct Console(u32);
    impl Console {
        pub fn enable() -> Option<Self> {
            let mut animate = 1i32;
            let mut original = 0;
            let mut info = CONSOLE_SCREEN_BUFFER_INFO::default();
            // SAFETY: The console handle is borrowed, and all output pointers
            // refer to live, correctly sized stack variables for the call.
            unsafe {
                let handle = GetStdHandle(STD_ERROR_HANDLE);
                SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&raw mut animate).cast(), 0);
                if animate == 0
                    || GetConsoleMode(handle, &mut original) == 0
                    || GetConsoleScreenBufferInfo(handle, &mut info) == 0
                    || info.srWindow.Right - info.srWindow.Left < 35
                {
                    return None;
                }
                let vt = original | ENABLE_VIRTUAL_TERMINAL_PROCESSING;
                if vt != original && SetConsoleMode(handle, vt) == 0 {
                    return None;
                }
            }
            Some(Self(original))
        }
    }
    impl Drop for Console {
        fn drop(&mut self) {
            // SAFETY: No ownership is taken. Only undo our own change.
            if self.0 & ENABLE_VIRTUAL_TERMINAL_PROCESSING == 0 {
                unsafe {
                    SetConsoleMode(GetStdHandle(STD_ERROR_HANDLE), self.0);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn glide_is_time_based_and_stays_on_one_line() {
        let a = frame("Thinking", 0.);
        let b = frame("Thinking", 0.33);
        assert_ne!(a, b);
        for f in [a, b, frame("Preparing tool", 179.)] {
            assert!(f.starts_with('\r') && f.ends_with("\x1b[K"));
            assert!(!f.contains('\n'));
            assert!(crate::display(&f, "\0").chars().count() < 36);
        }
    }
}
