import test from 'node:test';
import assert from 'node:assert/strict';
import '../canvas-bg.js';

const themes = ['eldritch','abyssal','rosepine','rosepine-dawn','catppuccin-mocha','eink-paper','eink-night','abyssal-daylight'];
test('all eight themes have distinct animated geometry and honor Off', () => {
  const engine = Object.create(globalThis.AmbientCanvasEngine.prototype);
  let commands = [];
  const ctx = new Proxy({}, {get(_, key) {
    if (key === 'createRadialGradient' || key === 'createLinearGradient') return () => ({addColorStop(){}});
    return (...args) => commands.push([key,...args]);
  }});
  const color = {r:100,g:140,b:160};
  Object.assign(engine,{ctx,width:1100,height:760,mode:'subtle',elapsed:0,
    colors:{primary:color,secondary:color,tertiary:color,alpha:0.1}});
  const paths = new Set();
  for (const theme of themes) {
    engine.theme=theme;
    engine._seedEntities();
    commands=[];
    engine.elapsed=0;
    engine.renderFrame();
    assert.ok(commands.filter(([op])=>op==='stroke').length >= 5,theme);
    paths.add(JSON.stringify(commands));
    const first=JSON.stringify(commands);
    commands=[];
    engine.elapsed=4;
    engine._stepEntities(4);
    engine.renderFrame();
    assert.notEqual(JSON.stringify(commands),first,theme);
  }
  assert.equal(paths.size,8);
  commands=[];
  engine.mode='off';
  engine.renderFrame();
  assert.deepEqual(commands,[['clearRect',0,0,1100,760]]);
});
