//! WorkAnything regression for concurrent AT-SPI state queries and UI updates.
use crate::{context::Context, ActionHandlerNoMut, AppContext, PlatformNode, State, WindowBounds};
use accesskit::{ActionRequest, Node, NodeId, Role, Tree, TreeUpdate};
use std::sync::{mpsc, Arc, Barrier};
use std::time::Duration;

struct Handler;
impl ActionHandlerNoMut for Handler {
    fn do_action(&self, _request: ActionRequest) {}
}
fn tree() -> accesskit_consumer::Tree {
    accesskit_consumer::Tree::new(
        TreeUpdate {
            nodes: vec![(NodeId(0), Node::new(Role::Window))],
            tree: Some(Tree::new(NodeId(0))),
            focus: NodeId(0),
        },
        true,
    )
}
#[test]
fn state_queries_do_not_deadlock_tree_updates() {
    let context = Context::new(
        &AppContext::new(None),
        tree(),
        Arc::new(Handler),
        WindowBounds::default(),
    );
    let node = PlatformNode::new(&context, 0, NodeId(0));
    assert!(node.state().contains(State::Active));
    let barrier = Arc::new(Barrier::new(3));
    let (done, received) = mpsc::channel();
    let writer_context = context.clone();
    let writer_barrier = barrier.clone();
    let writer_done = done.clone();
    std::thread::spawn(move || {
        writer_barrier.wait();
        for _ in 0..50_000 {
            let _guard = writer_context.tree.write().unwrap();
            std::hint::black_box(&_guard);
        }
        writer_done.send(()).unwrap();
    });
    let reader_barrier = barrier.clone();
    std::thread::spawn(move || {
        reader_barrier.wait();
        for _ in 0..50_000 {
            assert!(node.state().contains(State::Active));
        }
        done.send(()).unwrap();
    });
    barrier.wait();
    for _ in 0..2 {
        received.recv_timeout(Duration::from_secs(8)).expect(
            "AT-SPI reader and UI writer must both finish without recursive read-lock deadlock",
        );
    }
    drop(context);
}
