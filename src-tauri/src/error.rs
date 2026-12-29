use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Message(String),
    #[error("the KO II said no: {0}")]
    Rejected(String),
    /// The firmware is printing debug text. All traffic must stop until it is restarted.
    #[error("the KO II reported an internal error ({0}). Turn it off and on again before doing anything else")]
    DeviceFault(String),
    #[error("the KO II stopped answering. Turn it off and on again before doing anything else")]
    Timeout,
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

impl AppError {
    pub fn msg(text: impl Into<String>) -> Self {
        Self::Message(text.into())
    }

    /// True when the device may be in a bad state and needs a power cycle.
    pub fn needs_restart(&self) -> bool {
        matches!(self, Self::DeviceFault(_) | Self::Timeout)
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, AppError>;
