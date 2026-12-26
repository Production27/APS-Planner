// Keep one renderer across visits. A project colour change also affects
// baked textures, so replace the model graph and reuse the WebGL context.
let scene, cancelWarm, renderer;
function stop() {
  cancelWarm?.();
  cancelWarm = null;
  scene?.H3S.clearJump();
  scene?.H3.finishNow();
  scene?.H3.stop();
}
function discard({ H3, H3S }) {
  H3S.disposeJobs();
  const resources = new Set([H3.kit.environment, H3S.O.warmTarget, H3S.O.mini?.rt]);
  for (const root of [H3.scene, H3S.O.mini?.scene]) root?.traverse(o => {
    resources.add(o.geometry);
    resources.add(o.shadow);
    if (o.isInstancedMesh) resources.add(o);
    for (const m of [o.material].flat()) {
      if (!m) continue;
      resources.add(m);
      for (const value of Object.values(m)) if (value?.isTexture) resources.add(value);
    }
  });
  resources.forEach(r => r?.dispose());
  renderer.renderLists.dispose();
}
let markRow, shown = 0;
// A phone may take the picture's memory back while the app is in the background.
function restore(canvas) {
  if (!scene) return;
  const running = !!cancelWarm;
  stop();
  discard(scene);
  scene = null;
  if (running) start(canvas, shown, markRow);
}
function start(canvas, index, mark) {
  markRow = mark;
  shown = index;
  const root = canvas.parentElement;
  if (scene && scene.H3.kit.red !== scene.H3.css('--red')) {
    stop();
    discard(scene);
    scene = null;
  }
  if (!scene) {
    const fresh = createScene(root);
    fresh.H3.init(canvas, renderer);
    if (!renderer) canvas.addEventListener('webglcontextrestored', () => restore(canvas));
    renderer = fresh.H3.renderer;
    fresh.H3S.boot(mark);
    scene = fresh;
  }
  const { H3, H3S } = scene;
  H3.shift = root.clientWidth <= 860 ? 0 : .18;
  H3.theme();
  if (!cancelWarm) {
    // Navigation can outrun the script load. Initialize the office textures first.
    H3S.ensure(0);
    H3S.rest(H3S.isReady(index) ? index : 0);
    H3.render();
    cancelWarm = H3S.warm();
    if (!H3S.isReady(index)) change(index, 'jump');
  }
}
function change(index, mode) {
  shown = index;
  const { H3, H3S } = scene;
  H3.finishNow();
  H3S.clearJump();
  const done = () => markRow(-1);
  H3S.request(index, () => {
    if (mode === 'forward') H3S.forward(index, done);
    else if (mode === 'replay') H3S.replay(index, done);
    else H3S.jump(index, done);
  });
}
window.teamSyncPicture = { start, change, stop };
