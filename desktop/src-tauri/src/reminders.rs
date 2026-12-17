// Snapshot replacement is authoritative. Never persist a second copy of task
// data. Use the absolute epoch supplied by the web engine, also after wake.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub id: String,
    pub task_id: String,
    pub fire_at: i64,
    #[serde(default)]
    pub urgent: bool,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
}
pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
impl Reminder {
    pub fn key(&self) -> (String, i64) {
        (self.id.clone(), self.fire_at)
    }
    pub fn sanitize(&mut self, at: i64) -> bool {
        let id = |s: &str| {
            !s.is_empty()
                && s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
        };
        if !id(&self.id)
            || !id(&self.task_id)
            || self.fire_at < at - 3_600_000
            || self.fire_at > at + 604_860_000
        {
            return false;
        }
        for item in [&mut self.title, &mut self.due].into_iter().flatten() {
            *item = item.chars().filter(|v| !v.is_control()).take(256).collect();
        }
        true
    }
}

#[derive(Default, Clone, Deserialize, Serialize)]
pub struct Batch {
    pub items: Vec<Reminder>,
    #[serde(default)]
    pub active: Vec<Reminder>,
    #[serde(default)]
    pub at: i64,
}
impl Batch {
    pub fn prepare(&mut self, current: i64) -> bool {
        if self.items.len() > 500 || self.active.len() > 100 {
            return false;
        }
        if self.at == 0 {
            self.at = current;
        }
        if !(current - 120_000..=current + 5000).contains(&self.at) {
            return false;
        }
        self.items.retain_mut(|item| item.sanitize(current));
        self.items.sort_by_key(|item| item.fire_at);
        self.active
            .retain_mut(|item| item.sanitize(current) && item.fire_at <= current + 1000);
        true
    }
}

#[derive(Default)]
pub struct Queue {
    pub upcoming: Vec<Reminder>,
    pub ringing: Vec<Reminder>,
    seen: HashMap<(String, i64), i64>,
    pub updated: i64,
    pub next_sound: i64,
    pub sounds_left: u8,
}
impl Queue {
    pub fn replace(&mut self, batch: &Batch, at: i64) -> bool {
        if batch.at < self.updated && self.updated <= at + 5000 {
            return false;
        }
        self.updated = batch.at;
        self.seen.retain(|_, seen| *seen > at - 3_600_000);
        let same = |a: &Reminder, b: &Reminder| {
            a.id == b.id && a.fire_at == b.fire_at && a.task_id == b.task_id
        };
        // Reconcile the visible title as well. Hiding titles must also redact
        // a panel that is already open. Newer snapshot wins a simultaneous edit.
        self.ringing.retain_mut(|r| {
            if let Some(live) = batch
                .active
                .iter()
                .chain(&batch.items)
                .find(|item| same(item, r))
            {
                *r = live.clone();
                true
            } else {
                false
            }
        });
        let old = std::mem::replace(&mut self.upcoming, batch.items.clone());
        for active in &batch.active {
            // Accept a last-minute sync or a clock tick that passed an armed
            // item. Do not replay a backlog on every sign-in.
            if (active.fire_at >= at - 30_000 || old.iter().any(|r| same(r, active)))
                && !self.seen.contains_key(&active.key())
                && !self.upcoming.iter().any(|r| same(r, active))
            {
                self.upcoming.push(active.clone());
            }
        }
        if self.ringing.is_empty() {
            self.sounds_left = 0;
        }
        true
    }
    pub fn tick(&mut self, at: i64) -> Vec<Reminder> {
        let mut due = vec![];
        self.upcoming.retain(|item| {
            if item.fire_at > at {
                return true;
            }
            if item.fire_at >= at - 3_600_000 && self.seen.insert(item.key(), at).is_none() {
                due.push(item.clone());
            }
            false
        });
        due
    }
    pub fn show(&mut self, item: Reminder, at: i64) {
        if item.urgent {
            self.sounds_left = 6;
            self.next_sound = at;
        }
        self.ringing.push(item);
        self.ringing
            .sort_by_key(|item| (!item.urgent, item.fire_at));
    }
    pub fn should_ring(&mut self, at: i64) -> bool {
        if self.sounds_left == 0 || self.next_sound > at || !self.ringing.iter().any(|r| r.urgent) {
            return false;
        }
        self.next_sound = at + 10_000;
        self.sounds_left -= 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const T: i64 = 2_000_000_000_000;
    fn item(time: i64) -> Reminder {
        Reminder {
            id: "r".into(),
            task_id: "t".into(),
            fire_at: time,
            urgent: true,
            title: Some("Call".into()),
            due: None,
        }
    }
    fn batch(time: i64) -> Batch {
        Batch {
            items: vec![item(time)],
            at: T,
            ..Batch::default()
        }
    }
    #[test]
    fn no_replay_or_duplicate_ring() {
        let mut q = Queue::default();
        q.replace(&batch(T + 500), T);
        assert!(q.tick(T).is_empty());
        assert_eq!(q.tick(T + 500).len(), 1);
        q.replace(&batch(T + 500), T + 500);
        assert!(q.tick(T + 600).is_empty());
    }
    #[test]
    fn cancellation_and_reschedule_replace_the_firing() {
        let mut q = Queue::default();
        q.replace(&batch(T + 1), T);
        q.replace(&batch(T + 5000), T);
        assert!(q.tick(T + 2).is_empty());
        q.replace(
            &Batch {
                at: T + 3,
                ..Default::default()
            },
            T + 3,
        );
        assert!(!q.replace(&batch(T + 1), T + 4));
        assert!(q.tick(T + 10000).is_empty());
    }
    #[test]
    fn a_delayed_tick_after_wake_rings_once_and_clears_on_lock() {
        let mut q = Queue::default();
        q.replace(&batch(T + 10), T);
        let mut active = item(T + 10);
        active.title = None;
        let now = T + 300_000;
        q.replace(
            &Batch {
                active: vec![active],
                at: now,
                ..Default::default()
            },
            now,
        );
        let due = q.tick(now);
        assert_eq!(due[0].title, None);
        q.show(due[0].clone(), now);
        assert!(q.should_ring(now));
        assert!(!q.should_ring(now + 1));
        q.replace(
            &Batch {
                at: now + 2,
                ..Default::default()
            },
            now + 2,
        );
        assert!(q.ringing.is_empty());
        assert!(!q.should_ring(now + 20000));
    }
    #[test]
    fn validate_input_and_dont_replay_historical_alerts() {
        let mut b = batch(T + 100);
        b.items[0].task_id = "file://x".into();
        b.active.push(item(T - 240_000));
        assert!(b.prepare(T));
        assert!(b.items.is_empty());
        let mut q = Queue::default();
        q.replace(&b, T);
        assert!(q.tick(T).is_empty());
        assert!(!Batch {
            items: vec![item(T); 501],
            ..Default::default()
        }
        .prepare(T));
    }
}
