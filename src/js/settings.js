/* ============ 3b. DEVICE SETTINGS: audio output, zoom, hardware acceleration ============ */
const canPickOutput = !!(au.setSinkId && navigator.mediaDevices);
const outputId = () => localStorage.getItem('simple.output') || '';
const outputs = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
// if the saved device is unplugged we play on the system default, and switch back when it returns
async function applyOutput(){
  if (!canPickOutput) return;
  const id = outputId();
  try{
    const there = id && (await outputs()).some(d => d.deviceId === id);
    const sink = there ? id : '';
    try{await au.setSinkId(sink)}catch(e){console.warn('Could not switch audio output', e)}
    if (typeof applyEqualizerSinkId === 'function') await applyEqualizerSinkId(sink);
  }catch(e){console.warn('Could not switch audio output', e)}
}
if (canPickOutput){
  applyOutput();
  navigator.mediaDevices.addEventListener('devicechange', async () => {await applyOutput(); if (view.kind === 'settings' && !q) render()});
}

async function renderDeviceSettings(box){
  const list = canPickOutput ? await outputs() : [];
  const s = window.native ? await window.native.getSettings() : null;
  const z = window.native ? await window.native.zoom() : 1;
  if (!box.isConnected) return;
  const seg = (act, items) => `<div class="seg">${items.map(([v, label, on]) => `<button class="${on ? 'on' : ''}" data-act="${act}" data-v="${v}">${label}</button>`).join('')}</div>`;
  let html = '';
  if (canPickOutput){
    const id = outputId(), known = list.some(d => d.deviceId === id);
    html += `<section>${lab('Output device')}<select class="pick" id="outputSel" aria-label="Output device"><option value="">System default</option>${list.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === id ? 'selected' : ''}>${esc(d.label || 'Output ' + (i + 1))}</option>`).join('')}${id && !known ? `<option value="${esc(id)}" selected>Saved device (not connected)</option>` : ''}</select></section>`;
  }
  if (s){
    html += `<section>${lab('Zoom')}${seg('zoom', [[-1, '−'], [0, Math.round(z * 100) + '%'], [1, '+']])}<p class="meta hint">Ctrl + and Ctrl − change the size, Ctrl 0 resets it.</p></section>`;
    html += `<section>${lab('Hardware acceleration')}${seg('hw', [['1', 'On', s.hwAccel], ['0', 'Off', !s.hwAccel]])}<p class="meta hint">Turn off to keep the app from using the GPU and its memory. The CPU does the drawing instead.</p>${s.hwAccel !== s.hwActive ? '<button class="btn sm" data-act="relaunch">Restart to apply</button>' : ''}</section>`;
  }
  box.insertAdjacentHTML('beforeend', html);
  const sel = box.querySelector('#outputSel');
  if (sel) sel.onchange = () => {localStorage.setItem('simple.output', sel.value); applyOutput()};
}
if (window.native) window.native.onZoom(() => {if (view.kind === 'settings' && !q) render()});
