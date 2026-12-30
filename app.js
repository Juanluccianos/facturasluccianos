/* =============================================================================
 *  Facturas de Proveedores — Lucciano's (frontend)
 *  Vanilla JS, sin build. Habla con el Worker (window.FACTURAS_API).
 *  Rutas por hash: #/tablero, #/bandeja, #/facturas, #/factura/ID, #/shares,
 *                  #/proveedores, #/admin, #/cuenta, #/propuestas, #/pago/ID
 *  Otros países (2.12.0): #/x/inicio, #/x/facturas, #/x/factura/ID, #/x/proveedores
 * ============================================================================= */
'use strict';

/* Entrada desde Herramientas: si en este navegador quedó la sesión de OTRA persona (o una sesión vieja,
   anterior al login único), se descarta y el portal consigue la de quien está usando la compu. */
(function controlarCuenta() {
  const m = location.hash.match(/^#portal(?:!(\d+))?(?:=.*)?$/);
  if (!m) return;
  try {
    const uid = m[1], claves = ['facturas_token'];
    const tok = localStorage.getItem(claves[0]) || '';
    const token = (() => { try { const j = JSON.parse(tok); return (j && j.token) || j || ''; } catch { return tok; } })();
    const central = /^[A-Za-z0-9_-]{43}$/.test(String(token));
    const dueno = localStorage.getItem('herr_uid');
    if (token && (!central || (uid && dueno !== uid))) { claves.forEach(k => localStorage.removeItem(k)); localStorage.removeItem('herr_uid'); }
    if (uid) history.replaceState(null, '', location.pathname + location.search + location.hash.replace('!' + uid, ''));
  } catch (e) { /* sin storage */ }
})();

// ---------------------------------------------------------------------------
//  Estado y utilidades
// ---------------------------------------------------------------------------
// La dirección del servidor es fija: no se puede cambiar desde un link ni queda guardada en el navegador.
// Se borra la que pudo haber quedado de versiones anteriores.
try { localStorage.removeItem('facturas_api'); } catch (e) { /* sin storage */ }
const API = String(window.FACTURAS_API).replace(/\/$/, '');

// Login único: la sesión viene del portal de Herramientas (Worker acceso-api)
const PORTAL = 'https://herramientas.luccianos.com.ar';
const ACCESO_API = 'https://acceso-api.lucciano-viaticos.workers.dev';
const ACCESO_APP = 'facturas';
// Se entra solo desde el portal de Herramientas: los usuarios y las claves se manejan ahí.
const LOGIN_VIEJO = false;
const esTokenViejo = (t) => /^[a-f0-9]{64}$/i.test(t || '');

const S = { token: null, user: null, arca: 'off', cuentas: null, pdfUrl: null, vista: null };
try { S.token = localStorage.getItem('facturas_token'); } catch { /* sin storage */ }

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const plu = (n, uno, varios) => `${n} ${Number(n) === 1 ? uno : varios}`;   // plurales: "1 factura", "3 facturas"
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NIVEL = { carga: 1, aprobador: 2, admin: 3 };
const puede = (rol) => S.user && NIVEL[S.user.rol] >= NIVEL[rol];

const fmtNum = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Formateadores a prueba de datos raros: nunca devuelven "undefined", "NaN" ni "Invalid Date".
const $$m = (n) => { if (n === null || n === undefined || n === '') return '—'; const x = Number(n); return Number.isFinite(x) ? (S.simbolo || '$') + ' ' + fmtNum.format(x) : '—'; };
// Fechas: acepta AAAA-MM-DD (nuestra base) y DD/MM/AAAA (Shares); cualquier otra cosa se muestra tal cual
const fmtF = (v) => {
  if (!v) return '—';
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[3].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[1]}`;
  if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/))) return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
};
const fmtFH = (s) => {
  if (!s) return '—';
  const t = String(s);
  const d = new Date(t.replace(' ', 'T') + (/Z|[+-]\d{2}:?\d{2}$/.test(t) || !/\d{2}:\d{2}/.test(t) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? fmtF(t) : d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
};
const nroCbte = (f) => (f.pto_vta != null && f.numero != null) ? `${String(f.pto_vta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}` : '—';
const fmtCuit = (c) => { c = String(c || ''); return c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : (c || '—'); };
const TIPOS = { 1: 'FA', 2: 'ND A', 3: 'NC A', 6: 'FB', 7: 'ND B', 8: 'NC B', 11: 'FC', 12: 'ND C', 13: 'NC C', 51: 'FM', 52: 'ND M', 53: 'NC M', 201: 'FCE A', 202: 'ND FCE A', 203: 'NC FCE A', 206: 'FCE B', 207: 'ND FCE B', 208: 'NC FCE B', 211: 'FCE C', 212: 'ND FCE C', 213: 'NC FCE C', 17: 'LSP A', 18: 'LSP B', 81: 'TFA', 82: 'TFB', 83: 'Tique' };
const ESTADOS = { recibida: 'En cola de lectura', leyendo: 'Leyendo', excepcion: 'En excepción', lista: 'Lista para Shares', en_cola: 'En cola para Shares', enviando: 'Enviando a Shares', cargada: 'Cargada en Shares', error_shares: 'Error Shares', rechazada: 'Rechazada', no_factura: 'No es factura' };
const METODOS = { plantilla: 'Configuración del proveedor', plantilla_pendiente: 'Configuración pendiente', reglas: 'Reglas generales (sin IA)', ia: 'Gemini (IA)', manual: 'Carga manual', no_factura: 'Detectado sin IA' };
const badgeMetodo = (m) => m ? `<span class="badge ${m === 'ia' ? 'b-normal' : m === 'plantilla' ? 'b-ok' : 'b-aviso'}">${esc(METODOS[m] || m)}</span>` : '';
const badgeEstado = (e) => `<span class="badge b-${esc(e)}">${esc(ESTADOS[e] || e)}</span>`;
const JURIS = ['SIRCIP', 'BUENOS AIRES', 'CABA', 'CORDOBA', 'SANTA FE', 'MENDOZA', 'NEUQUEN', 'SALTA', 'TUCUMAN', 'CHACO', 'MISIONES', 'RIO NEGRO', 'CORRIENTES', 'CHUBUT', 'LA PAMPA', 'TIERRA DEL FUEGO', 'CATAMARCA', 'SANTA CRUZ', 'ENTRE RIOS'];

function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'ver' + (error ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = ''; }, error ? 6000 : 3000);
}

/* Redibujo suave: cuando llegan datos nuevos de fondo, la pantalla se actualiza sin saltos (sin animaciones,
   en el mismo lugar del scroll). Si la persona está escribiendo o tiene una ventana abierta, espera a que termine. */
let redibujoPendiente = null;
function ocupadoParaRedibujar() {
  const a = document.activeElement;
  if (a && a.matches && a.matches('input, textarea, select, [contenteditable="true"]')) return true;
  // Solo cuenta una ventana que se esté viendo de verdad (la caja de la ventana existe siempre, adentro de un contenedor oculto)
  return [...document.querySelectorAll('dialog[open], .modal-bg:not(.hidden), .modal.abierto, .hoja.abierta, .overlay.abierto, [aria-modal="true"]')]
    .some(e => !e.closest('[hidden]') && e.getClientRects().length > 0);
}
function redibujoSuave(dibujar) {
  clearTimeout(redibujoPendiente);
  if (ocupadoParaRedibujar()) { redibujoPendiente = setTimeout(() => redibujoSuave(dibujar), 2500); return; }
  if (!document.getElementById('estilo-redibujo')) document.head.insertAdjacentHTML('beforeend', '<style id="estilo-redibujo">.redibujo-suave *, .redibujo-suave *::before, .redibujo-suave *::after { animation: none !important; transition: none !important; }</style>');
  const y = window.scrollY, raiz = document.documentElement;
  const scrolls = [...document.querySelectorAll('main, .main, .contenido, .tabla-wrap')].map(e => [e, e.scrollTop]);
  raiz.classList.add('redibujo-suave');
  Promise.resolve().then(dibujar).catch(() => null).then(() => new Promise(r => setTimeout(r, 60))).then(() => {
    window.scrollTo(0, y);
    scrolls.forEach(([e, t]) => { if (e.isConnected) e.scrollTop = t; });
    requestAnimationFrame(() => requestAnimationFrame(() => raiz.classList.remove('redibujo-suave')));
  });
}

/* ---- Pantallas rápidas: el inicio y la salud muestran al instante lo último que se vio y se actualizan solas
   de fondo (si llegó algo nuevo, la pantalla se vuelve a dibujar). Se guarda en este navegador, por persona. ---- */
const RAPIDAS = /^\/api\/(tablero|salud|config|auditoria)(\?|$)|^\/api\/ext\/(tablero|salud)\?|^\/api\/admin\/gasto-ia\?meses=6$|^\/api\/cuentas\?todas=1$|^\/api\/pagos\/cuentas(\?soc=[A-Z0-9]+)?$|^\/api\/facturas\?(limite=6&orden=id|estado=excepcion&limite=500&orden=id)$/;
const RAPIDA_FRESCA_MS = 15000;
const rapidaEnCurso = new Set();
let rapidaRedibujo = null;
function rapidaClave(path) { let u = ''; try { u = localStorage.getItem('herr_uid') || ''; } catch (e) { /* sin storage */ } return 'rapida:' + u + ':' + path; }
function rapidaGuardar(k, d) { try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), data: d })); } catch (e) { /* sin lugar: se ignora */ } }
// ---------------------------------------------------------------------------
//  Personas: nombre y apellido (como está cargado en el portal) en vez del mail. Se guarda en el
//  navegador para que las pantallas abran al instante y se renueva por atrás al entrar.
// ---------------------------------------------------------------------------
const PERSONAS_K = 'personas_v1:' + location.host;
let PERSONAS = (() => { try { return JSON.parse(localStorage.getItem(PERSONAS_K) || '{}') || {}; } catch (e) { return {}; } })();
function persona(x) {
  const s = String(x ?? '').trim();
  if (!s) return '';
  if (!s.includes('@')) return s === 'sistema' ? 'Sistema' : s;
  const e = s.toLowerCase().replace(/#reemplazado-\d+$/, '');
  if (PERSONAS[e]) return PERSONAS[e];
  const yo = S.user;
  if (yo && String(yo.email || '').toLowerCase() === e && yo.nombre && !String(yo.nombre).includes('@')) return yo.nombre;
  return e.split('@')[0];
}
function cargarPersonas(alCambiar) {
  return api('/api/personas').then(r => {
    const nuevo = (r && r.personas) || {};
    const cambio = JSON.stringify(nuevo) !== JSON.stringify(PERSONAS);
    PERSONAS = nuevo;
    try { localStorage.setItem(PERSONAS_K, JSON.stringify(nuevo)); } catch (e) { /* sin lugar */ }
    if (cambio && alCambiar) alCambiar();
  }).catch(() => null);
}
async function api(path, opts = {}) {
  // Multi-país: pagos, análisis y empresas se piden para la sociedad elegida (si no se pidió otra a propósito)
  if (typeof esExt === 'function' && esExt() && /^\/api\/(pagos|analisis|empresas)(\/|\?|$)/.test(path) && !/[?&]soc=/.test(path)) path += (path.includes('?') ? '&' : '?') + 'soc=' + encodeURIComponent(S.soc);
  const metodo = String(opts.method || 'GET').toUpperCase();
  if (metodo !== 'GET') {
    // se cambió algo: lo guardado de las pantallas rápidas (tablero, contadores) ya no vale
    const r = await apiRed(path, opts);
    try { const pre = rapidaClave(''); Object.keys(localStorage).filter(k => k.startsWith(pre)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* sin storage */ }
    return r;
  }
  if (opts.raw || !RAPIDAS.test(path)) return apiRed(path, opts);
  const k = rapidaClave(path);
  let c = null;
  try { c = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { c = null; }
  if (c && Date.now() - c.at < RAPIDA_FRESCA_MS) return c.data;
  if (!c) { const d = await apiRed(path, opts); rapidaGuardar(k, d); return d; }
  if (!rapidaEnCurso.has(k)) {
    rapidaEnCurso.add(k);
    const hash = location.hash;
    apiRed(path, opts).then(d => {
      const cambio = JSON.stringify(d) !== JSON.stringify(c.data);
      rapidaGuardar(k, d);
      if (cambio && /^\/api\/(ext\/)?tablero/.test(path)) S.cnt = null;   // 2.30.1: que los números del menú tomen el dato nuevo
      if (cambio && location.hash === hash) { clearTimeout(rapidaRedibujo); rapidaRedibujo = setTimeout(() => redibujoSuave(() => { if (typeof router === 'function') return router(); }), 150); }
    }).catch(() => { /* sin conexión: queda lo guardado */ }).finally(() => rapidaEnCurso.delete(k));
  }
  return c.data;
}

async function apiRed(path, { method = 'GET', body, raw = false } = {}) {
  // "Failed to fetch" = no llegó ninguna respuesta (corte de red, el Worker se reinició o se pasó de tiempo).
  // Las consultas (GET) se reintentan solas 2 veces; las que modifican datos no, para no duplicar nada.
  let res;
  for (let intento = 0; ; intento++) {
    try {
      res = await fetch(API + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (method === 'GET' && [502, 503, 504].includes(res.status) && intento < 2) throw new TypeError('HTTP ' + res.status);
      break;
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      if (method !== 'GET' || intento >= 2) throw new Error(method === 'GET' ? 'No hay conexión con el servidor. Probá de nuevo en unos segundos.' : 'Se cortó la conexión y no sé si se guardó. Recargá la factura antes de volver a intentar.');
      await new Promise(r => setTimeout(r, 700 * (intento + 1)));
    }
  }
  if (res.status === 401 && S.token && !path.startsWith('/api/login')) {
    salir(false);
    throw new Error('La sesión venció. Volvé a ingresar.');
  }
  if (raw) { if (!res.ok) throw new Error('HTTP ' + res.status); return res; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
  return data;
}

// Envuelve un botón: lo deshabilita con spinner mientras corre la acción
async function conBoton(btn, fn) {
  const txt = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="cargando"></span>'; }
  try { return await fn(); }
  catch (e) { toast(e.message, true); }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = txt; } }
}

function modal(html, { ancho = false, alMontar } = {}) {
  const m = $('#modal');
  $('.modal-box', m).classList.toggle('ancho', ancho);
  $('.modal-cuerpo', m).innerHTML = html;
  m.hidden = false;
  const cerrar = () => { m.hidden = true; $('.modal-cuerpo', m).innerHTML = ''; };
  $('.modal-cerrar', m).onclick = cerrar;
  m.onclick = (e) => { if (e.target === m) cerrar(); };
  if (alMontar) alMontar($('.modal-cuerpo', m), cerrar);
  const primero = $('input, textarea, select', m);
  if (primero) setTimeout(() => primero.focus(), 30);
  return cerrar;
}

// Confirmación propia (en vez de confirm() del navegador, que Chrome puede bloquear en silencio
// si alguna vez se tildó "no permitir más diálogos": ahí el botón parece no hacer nada)
function confirmar(texto, { boton = 'Sí, seguir', peligro = false } = {}) {
  return new Promise((resolve) => {
    let hecho = false;
    modal(`<h2 style="margin-bottom:6px">¿Confirmás?</h2><p class="muted" style="white-space:pre-line;margin:0 0 18px">${esc(texto)}</p>
      <div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn ${peligro ? 'btn-rojo' : 'btn-acento'}" data-si>${esc(boton)}</button></div>`, {
      alMontar: (el, cerrar) => {
        const fin = (v) => { if (hecho) return; hecho = true; cerrar(); resolve(v); };
        $('[data-si]', el).onclick = () => fin(true);
        $('[data-no]', el).onclick = () => fin(false);
        setTimeout(() => $('[data-si]', el)?.focus(), 0);
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!hecho) { hecho = true; resolve(false); } } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

function pedirTexto({ titulo, ayuda = '', etiqueta = 'Comentario', boton = 'Confirmar', minimo = 5, valor = '' }) {
  return new Promise((resolve) => {
    let listo = false;
    modal(`<h2>${esc(titulo)}</h2>${ayuda ? `<p class="muted">${esc(ayuda)}</p>` : ''}
      <div class="campo"><label>${esc(etiqueta)}</label><textarea id="pt-txt">${esc(valor)}</textarea></div>
      <div class="acciones"><button class="btn btn-negro" id="pt-ok">${esc(boton)}</button><button class="btn" id="pt-no">Cancelar</button></div>`, {
      alMontar: (el, cerrar) => {
        $('#pt-ok', el).onclick = () => {
          const v = $('#pt-txt', el).value.trim();
          if (v.length < minimo) { toast(`Escribí al menos ${minimo} caracteres.`, true); return; }
          listo = true; cerrar(); resolve(v);
        };
        $('#pt-no', el).onclick = () => { cerrar(); resolve(null); };
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!listo) resolve(null); } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

async function cuentas(forzar = false) {
  if (!S.cuentas || forzar) S.cuentas = (await api('/api/cuentas')).cuentas;
  return S.cuentas;
}
function nombreCuenta(cod) {
  const c = (S.cuentas || []).find(x => String(x.codigo_concepto) === String(cod));
  return c ? c.denominacion : '';
}
function datalistCuentas() {
  return `<datalist id="dl-cuentas">${(S.cuentas || []).map(c => `<option value="${c.codigo_concepto}">${esc(c.denominacion)}</option>`).join('')}</datalist>`;
}

// Lee un Excel/CSV con SheetJS → array de filas (array de arrays)
async function leerPlanilla(file) {
  if (!window.XLSX) throw new Error('No cargó la librería de Excel. Revisá la conexión.');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
}
// Un texto que empieza con = + - @ Excel lo toma como fórmula: se le antepone un apóstrofo. Los números quedan igual
const celdaCsv = (v) => { const s = String(v ?? ''); return `"${(/^([=+@\t\r]|-.)/.test(s) && !/^[+-]?[\d.,]+ ?%?$/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
function descargarCsv(nombre, filas) {
  const csv = filas.map(f => f.map(celdaCsv).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------------------
//  Sesión
// ---------------------------------------------------------------------------
function guardarToken(t) { S.token = t; try { t ? localStorage.setItem('facturas_token', t) : localStorage.removeItem('facturas_token'); } catch { } }
async function salir(llamarApi = true) {
  // Sesión del portal: se cierra en el portal
  if (llamarApi && S.token && !esTokenViejo(S.token)) {
    await fetch(ACCESO_API + '/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + S.token } }).catch(() => null);
    guardarToken(null); S.user = null;
    location.href = PORTAL;
    return;
  }
  return salirViejo(llamarApi);
}

// Llegada desde el portal: si ya tiene sesión entra al instante; si no, el portal le consigue una y lo devuelve
async function canjearAcceso() {
  // #portal o #portal=<ruta>: llega desde Herramientas (con la ruta a abrir, si vino del buscador o de un pendiente)
  const mPortal = location.hash.match(/^#portal(?:=(.+))?$/);
  if (mPortal) {
    const destino = mPortal[1] ? decodeURIComponent(mPortal[1]) : '';
    history.replaceState(null, '', location.pathname + location.search + destino);
    if (!S.token) { location.replace(PORTAL + '/#ir=' + ACCESO_APP); return 'redirigiendo'; }
    return;
  }
  const m = location.hash.match(/^#acceso=([\w-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search + '');
  try {
    const res = await fetch(ACCESO_API + '/canjear', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigo: m[1], app: ACCESO_APP }),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || 'No se pudo ingresar.');
    guardarToken(r.token);
    try { localStorage.setItem('herr_uid', String(r.usuario?.id || '')); } catch (e2) { /* sin storage */ }
  } catch (e) {
    setTimeout(() => toast(e.message.includes('fetch') ? 'No se pudo conectar para ingresar. Volvé a entrar desde el portal.' : e.message, true), 400);
  }
}

async function salirViejo(llamarApi = true) {
  if (llamarApi) await api('/api/logout', { method: 'POST' }).catch(() => null);
  guardarToken(null); S.user = null; S.cuentas = null;
  location.hash = '';
  vistaLogin();
}

// ---------------------------------------------------------------------------
//  Íconos (trazo de 2px, estilo feather) y avatares
// ---------------------------------------------------------------------------
const svgI = (p) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICO = {
  home: svgI('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>'),
  inbox: svgI('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'),
  doc: svgI('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>'),
  send: svgI('<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>'),
  users: svgI('<path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><circle cx="9" cy="8" r="4"/><path d="M17 11a3 3 0 1 0 0-6M21 21v-2a4 4 0 0 0-3-3.87"/>'),
  gear: svgI('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  search: svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  upload: svgI('<path d="M12 15V3M8 7l4-4 4 4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>'),
  refresh: svgI('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
  logout: svgI('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  check: svgI('<path d="M20 6 9 17l-5-5"/>'),
  arrow: svgI('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  back: svgI('<path d="M19 12H5M11 18l-6-6 6-6"/>'),
  user: svgI('<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>'),
  edit: svgI('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  copy: svgI('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
  shield: svgI('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>'),
  calc: svgI('<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8"/>'),
  x: svgI('<path d="M6 6l12 12M18 6 6 18"/>'),
  mail: svgI('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>'),
  sparkle: svgI('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>'),
  sun: svgI('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: svgI('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  info: svgI('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>'),
  alert: svgI('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  coin: svgI('<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5a2.5 2.5 0 0 0-2.5-1.5c-1.4 0-2.5.8-2.5 2s1.1 1.7 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2a2.6 2.6 0 0 1-2.5-1.5M12 6.5V8M12 16v1.5"/>'),
  ojo: svgI('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  ojoNo: svgI('<path d="M9.9 4.2A10 10 0 0 1 12 4c6.5 0 10 8 10 8a17 17 0 0 1-2.2 3.2M6.6 6.6A17 17 0 0 0 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M2 2l20 20"/>'),
  clock: svgI('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  calendar: svgI('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>'),
  chart: svgI('<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-8"/>'),
  chat: svgI('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z"/>'),
  phone: svgI('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>'),
  sliders: svgI('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  building: svgI('<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4"/>'),
  store: svgI('<path d="M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6"/>'),
  chev: svgI('<path d="m6 9 6 6 6-6"/>'),
  book: svgI('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>'),
};
const COLORES_AV = ['#b0254a', '#2d5bba', '#1f7a45', '#a85a07', '#6b4bb8', '#0f7d86', '#7a4a2e', '#c0392b'];
const iniciales = (s) => String(s || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !/^(SRL|SAS|S\.?A\.?|SA|SOCIEDAD|ANONIMA)$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || String(s || '?').slice(0, 1).toUpperCase();
const colorDe = (s) => COLORES_AV[[...String(s || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORES_AV.length];
const cuad = (s) => `<span class="cuad" style="background:${colorDe(s)}" aria-hidden="true">${esc(iniciales(s))}</span>`;
const nombreProv = (f) => f.razon_social_emisor || (f.mail_from || '').replace(/<.*>/, '').replace(/"/g, '').trim() || f.archivo_nombre || 'Sin identificar';
const $$corto = (n) => { n = Number(n) || 0; return Math.abs(n) >= 1e6 ? (S.simbolo || '$') + ' ' + (n / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' M' : $$m(n); };

// ---------------------------------------------------------------------------
//  Tiempo ahorrado (minutos por factura). Ajustalos cuando midas con cronómetro.
//  MANUAL (alguien con práctica): abrir mail y bajar PDF 0,5 · constatar en ARCA 1
//          · buscar proveedor y tipear cabecera 1,5 · netos/IVA/percepciones 1
//          · elegir cuenta, controlar y grabar 1  →  5 min
//  AUTO: entró sola, solo se mira y se aprueba en lote → 0,5 min
//  REVISADA: necesitó una persona (proveedor nuevo, cuenta, importes) → 3 min
// ---------------------------------------------------------------------------
const TIEMPOS = { manual: 5, auto: 0.5, revisada: 3 };
// Minutos ahorrados por un grupo de facturas cargadas: cada una según cómo entró (sola o revisada). No cambia después.
function ahorro(n, solas) { n = Number(n) || 0; solas = Math.min(Number(solas) || 0, n); return solas * (TIEMPOS.manual - TIEMPOS.auto) + (n - solas) * (TIEMPOS.manual - TIEMPOS.revisada); }
function minutosSistema(pctAuto) { const p = pctAuto == null ? 0.5 : pctAuto / 100; return p * TIEMPOS.auto + (1 - p) * TIEMPOS.revisada; }
function fmtDuracion(min) { min = Math.round(min); if (min < 60) return min + ' min'; const h = Math.floor(min / 60), m = min % 60; return h + ' h' + (m ? ' ' + m + ' min' : ''); }

// Ojito para ver la contraseña: se agrega solo a cualquier campo de contraseña que aparezca (login, Mi cuenta, modales)
function ojosClave(root = document) {
  $$('input[type="password"]:not([data-ojo])', root).forEach(inp => {
    inp.dataset.ojo = '1';
    const caja = document.createElement('span');
    caja.className = 'clave-caja';
    inp.parentNode.insertBefore(caja, inp);
    caja.appendChild(inp);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'clave-ojo'; b.tabIndex = -1;
    b.setAttribute('aria-label', 'Mostrar contraseña'); b.title = 'Mostrar contraseña';
    b.innerHTML = ICO.ojo;
    b.onclick = () => {
      const ver = inp.type === 'password';
      inp.type = ver ? 'text' : 'password';
      b.innerHTML = ver ? ICO.ojoNo : ICO.ojo;
      const t = ver ? 'Ocultar contraseña' : 'Mostrar contraseña';
      b.setAttribute('aria-label', t); b.title = t;
      inp.focus();
    };
    caja.appendChild(b);
  });
}
new MutationObserver(() => ojosClave()).observe(document.documentElement, { childList: true, subtree: true });

// Tema claro/oscuro (lo inicializa index.html antes de pintar)
function temaActual() { const t = document.documentElement.dataset.theme; return t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }
function alternarTema() {
  const nuevo = temaActual() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nuevo;
  try { localStorage.setItem('facturas_tema', nuevo); } catch { }
  const b = $('#b-tema'); if (b) b.innerHTML = nuevo === 'dark' ? ICO.sun : ICO.moon;
}

// ---------------------------------------------------------------------------
//  Motivos en criollo: cada código de excepción → grupo, título y tono
// ---------------------------------------------------------------------------
const GRUPOS = {
  reclamar: { t: 'Reclamar al proveedor', ico: 'shield', tono: 'neg', orden: 1 },
  manual: { t: 'Corregir datos', ico: 'doc', tono: 'warn', orden: 2 },
  nuevo: { t: 'Proveedor nuevo', ico: 'user', tono: 'acc', orden: 3 },
  alta: { t: 'Dar de alta en Shares', ico: 'user', tono: 'warn', orden: 4 },
  cuenta: { t: 'Elegir la cuenta', ico: 'coin', tono: 'acc', orden: 5 },
  lectura: { t: 'Leyendo', ico: 'clock', tono: 'info', orden: 7 },
};
// 2.22.0: cada motivo cae en una sola tarea. Lo repetido, lo que ya está en Shares, lo que no es factura y lo emitido a
// otro CUIT ya no llega acá: la app lo archiva sola (queda en Todas las facturas como rechazada, con "Reabrir").
const MOTIVOS = {
  PROVEEDOR_NUEVO: ['nuevo', 'Proveedor nuevo', 'Primera factura del proveedor: verificá el desglose y la cuenta y tocá “Confirmar proveedor”. Las siguientes se procesan automáticamente.'],
  FORMATO_CAMBIO: ['nuevo', 'Cambió el formato', 'La factura no se parece a las anteriores del proveedor: verificá la lectura y confirmá.'],
  PROVEEDOR_DESCONOCIDO: ['alta', 'No está en el maestro', 'Hay que darlo de alta para poder registrarla en Shares.'],
  PROVEEDOR_NO_EN_SHARES: ['alta', 'Darlo de alta en Shares', 'Shares no crea proveedores automáticamente: hay que darlo de alta en Shares y después tocá “Confirmar”.'],
  PROVEEDOR_COND_IVA: ['manual', 'Falta el tipo de factura', 'No se leyó si es A, B o C: completalo en Datos.'],
  YA_EN_SHARES: ['manual', 'Ya está en Shares', 'El comprobante ya está registrado en Shares.'],
  DUPLICADO: ['manual', 'Posible duplicada', 'Hay otra con el mismo número pero distinto total: verificá cuál está bien leída.'],
  IMPUTACION: ['cuenta', 'Elegir la cuenta', 'Elegí o confirmá la cuenta contable.'],
  CUENTA_INEXISTENTE: ['cuenta', 'Cuenta fuera del plan', 'La cuenta no existe en el plan de Shares: elegí otra.'],
  FISCAL_MAPEO: ['cuenta', 'Percepción sin cuenta', 'Hay una percepción sin cuenta contable asignada.'],
  ARITMETICA: ['manual', 'Los importes no cierran', 'La suma de los componentes no da el total: corregí lo que se leyó mal.'],
  QR_INCONSISTENTE: ['manual', 'No coincide con el QR', 'Lo leído no coincide con el QR de ARCA.'],
  MONEDA: ['manual', 'Moneda extranjera', 'Completá el tipo de cambio: se registra en pesos.'],
  FECHA: ['manual', 'Fecha rara', 'La fecha está fuera del rango esperado o podría tener el día y el mes dados vuelta.'],
  CBU: ['manual', 'CBU distinto', 'El CBU no coincide con el del maestro: validalo antes de pagar.'],
  CBU_NUEVO: ['manual', 'CBU nuevo', 'CBU no registrado antes para este proveedor.'],
  ARCA_RECHAZADO: ['reclamar', 'ARCA no la valida', 'El comprobante no figura en ARCA como emitido: solicitá al proveedor que la corrija.'],
  ARCA_ERROR: ['manual', 'ARCA no respondió', 'Se reintenta automáticamente cada 15 minutos.'],
  ARCA_PENDIENTE: ['manual', 'Falta constatar en ARCA', 'Se reintenta automáticamente; si no se leyó el receptor, completalo en Datos.'],
  ARCA_OFF: ['manual', 'ARCA apagado', 'La constatación está desactivada.'],
  ARCA_NO_APLICA: ['manual', 'Sin constatación ARCA', 'Servicio público o tique: ARCA no permite constatarlo.'],
  LECTURA: ['manual', 'No se pudo leer', 'Completá los datos que faltan mirando el PDF.'],
  NO_ES_FACTURA: ['manual', 'No parece una factura', 'Puede ser un remito o un resumen: si no es factura, tocá “No es factura”.'],
  TIPO_NO_SOPORTADO: ['manual', 'Tipo no contemplado', 'Este tipo de comprobante no se procesa automáticamente.'],
  FACTURA_B: ['reclamar', 'Factura B', 'Recibimos una B: si corresponde A, pedíselo al proveedor.'],
  DESTINATARIO: ['reclamar', 'Emitida a otro CUIT', 'No está a nombre de la empresa (o no se leyó el receptor).'],
  SHARES_CONSULTA: ['manual', 'No se pudo consultar Shares', 'No se pudo ver si ya estaba registrada.'],
};
const motivo = (cod) => { const m = MOTIVOS[cod] || ['manual', cod, '']; return { ...GRUPOS[m[0]], grupoT: GRUPOS[m[0]].t, g: m[0], t: m[1], d: m[2], titulo: m[1] }; };
// DESC_EXC se mantiene para compatibilidad (tablas viejas, CSV)
const DESC_EXC = Object.fromEntries(Object.entries(MOTIVOS).map(([k, v]) => [k, v[1]]));
const TONO_BADGE = { acc: 'b-acc', warn: 'b-warn', neg: 'b-critica', info: 'b-recibida' };

// Motivo principal de una factura (el más grave / prioritario)
function motivoPrincipal(f) {
  if (['recibida', 'leyendo'].includes(f.estado)) return { ...GRUPOS.lectura, g: 'lectura', titulo: 'Leyendo', d: f.error_proceso ? 'Último error: ' + f.error_proceso : 'El lector la procesa en minutos.' };
  const cods = (f.excepciones || '').split(',').filter(Boolean).map(x => { const [c, sev] = x.split(':'); return { c, sev, m: motivo(c) }; });
  if (!cods.length) return { ...GRUPOS.manual, g: 'manual', titulo: 'Revisar', d: f.error_proceso || 'Abrila para ver el detalle.' };
  // La tarea es la del grupo que va primero (reclamar → corregir → proveedor → alta → cuenta)
  cods.sort((a, b) => (a.sev === 'critica' ? 0 : 1) - (b.sev === 'critica' ? 0 : 1) || a.m.orden - b.m.orden);
  const p = cods[0].m;
  return { ...p, extra: cods.length - 1, codigos: cods.map(x => x.c) };
}

// ---------------------------------------------------------------------------
//  Login
// ---------------------------------------------------------------------------
// Color de la barra del navegador en el celu (pistacho en el login, el normal adentro)
function colorBarra(c) {
  $$('meta[name="theme-color"]').forEach(m => { if (!m.dataset.orig) m.dataset.orig = m.content; m.content = c || m.dataset.orig; });
}

async function vistaLogin() {
  let setup = false;
  try { setup = (await api('/api/estado')).setup_requerido; } catch (e) {
    $('#app').innerHTML = `<div class="login"><div class="login-arte"><img src="logo-negro.png" alt="Lucciano's"><div></div></div>
      <div class="login-form"><div class="caja"><h1>Sin conexión</h1><p>No pude conectar con el servidor (${esc(API)}).<br>${esc(e.message)}</p><button class="btn btn-acento btn-grande" onclick="location.reload()">${ICO.refresh}Reintentar</button></div></div></div>`;
    return;
  }
  $('#app').innerHTML = `<div class="login">
    <div class="login-arte"><img src="logo-negro.png" alt="Lucciano's"><p class="login-sub">Facturas de proveedores</p>
      <div class="login-txt"><h2>Gestión de facturas de proveedores.</h2><p>Recepción por correo, lectura automática, validación contra ARCA y registro en Shares. Solo requieren intervención las facturas con observaciones.</p></div>
      <div class="pasos"><span>${ICO.mail}Llega por mail</span><span>${ICO.sparkle}Se lee automáticamente</span><span>${ICO.shield}ARCA la valida</span><span>${ICO.send}Va a Shares</span></div></div>
    <div class="login-form"><form id="f-login">
      <h1>${setup ? 'Primer ingreso' : 'Ingresar'}</h1>
      <p>${setup ? 'Creá el usuario administrador.' : "Entrá desde el portal de Herramientas, con tu usuario de Lucciano's."}</p>
      ${setup ? '' : `<a class="btn btn-acento btn-grande" href="${PORTAL}/#ir=${ACCESO_APP}" style="text-decoration:none;justify-content:center">Ir al portal ${ICO.arrow}</a>`}
      ${setup ? '' : (LOGIN_VIEJO ? '<details class="login-viejo" style="margin-top:22px"><summary style="cursor:pointer;color:var(--muted,#777);font-size:13.5px">Ingresar con la clave anterior de Facturas</summary><div style="margin-top:14px">' : '<div hidden>')}
      ${setup ? '<div class="campo"><label for="lg-n">Nombre</label><input id="lg-n" name="nombre" required autocomplete="name"></div>' : ''}
      <div class="campo"><label for="lg-u">Mail</label><input id="lg-u" name="email" type="email" required autocomplete="username"></div>
      <div class="campo"><label for="lg-p">Contraseña</label><input id="lg-p" name="password" type="password" required autocomplete="${setup ? 'new-password' : 'current-password'}" minlength="${setup ? 10 : 1}"></div>
      <div class="campo hidden" id="c-totp"><label for="lg-t">Código de verificación</label><input id="lg-t" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" class="mono"></div>
      <button class="btn btn-acento btn-grande" type="submit">${setup ? 'Crear y entrar' : 'Entrar'} ${ICO.arrow}</button>
      ${setup ? '' : (LOGIN_VIEJO ? '</div></details>' : '</div>')}
    </form></div></div>`;
  colorBarra('#A8C686');
  $('#f-login').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    await conBoton($('button[type=submit]', e.target), async () => {
      const r = await api(setup ? '/api/setup' : '/api/login', { method: 'POST', body: fd });
      if (r.requiere_totp) { $('#c-totp').classList.remove('hidden'); $('#c-totp input').focus(); toast('Ingresá el código de tu app autenticadora.'); return; }
      colorBarra(null); guardarToken(r.token); S.user = r.usuario;
      if (!location.hash) location.hash = '#/tablero';
      iniciar();
    });
  };
}

// ---------------------------------------------------------------------------
//  Shell (barra lateral + barra superior + menú inferior en celular) y router
// ---------------------------------------------------------------------------
const RUTAS = [
  { re: /^#\/tablero$/, v: vistaTablero, nav: 'tablero', miga: '<b>Inicio</b>' },
  { re: /^#\/bandeja$/, v: vistaBandeja, nav: 'bandeja', miga: 'Trabajo / <b>Para revisar</b>' },
  { re: /^#\/no-facturas$/, v: vistaNoFacturas, nav: 'no-facturas', miga: 'Trabajo / <b>No son facturas</b>' },
  { re: /^#\/facturas$/, v: vistaFacturas, nav: 'facturas', miga: 'Trabajo / <b>Todas las facturas</b>' },
  { re: /^#\/factura\/(\d+)$/, v: vistaFactura, nav: 'bandeja', miga: 'Trabajo / <b>Factura</b>' },
  { re: /^#\/shares$/, v: vistaShares, nav: 'shares', miga: 'Trabajo / <b>Enviar a Shares</b>' },
  { re: /^#\/proveedores$/, v: vistaProveedores, nav: 'proveedores', miga: 'Datos / <b>Proveedores</b>' },
  { re: /^#\/proveedor\/(\d{11})$/, v: vistaFicha, nav: 'proveedores', miga: 'Datos / Proveedores / <b>Ficha</b>' },
  { re: /^#\/pagos$/, v: vistaPagos, nav: 'pagos', miga: 'Trabajo / <b>Agenda de pagos</b>' },
  { re: /^#\/propuestas$/, v: vistaPropuestas, nav: 'propuestas', miga: 'Pagos / <b>Propuestas</b>' },
  { re: /^#\/pagos-resueltos$/, v: vistaPagosResueltos, nav: 'pagos-resueltos', miga: 'Pagos / <b>Ya resueltas</b>' },   // 2.27.0: Director
  { re: /^#\/propuesta\/nueva$/, v: vistaPropuestaEditar, nav: 'propuestas', miga: 'Pagos / <b>Nueva propuesta</b>' },
  { re: /^#\/propuesta\/(\d+)\/editar$/, v: vistaPropuestaEditar, nav: 'propuestas', miga: 'Pagos / <b>Editar propuesta</b>' },
  { re: /^#\/analisis-pagos$/, v: vistaAnalisisPagos, nav: 'analisis-pagos', miga: 'Pagos / <b>Análisis de pagos</b>' },
  { re: /^#\/pagos-ajustes$/, v: vistaAjustesPagos, nav: 'propuestas', miga: 'Pagos / <b>Ajustes</b>' },
  { re: /^#\/tesoreria$/, v: vistaTesoreria, nav: 'tesoreria', miga: 'Pagos / <b>Pagos de Tesorería</b>' },   // 2.25.0: admin lo ve (solo lectura)
  { re: /^#\/pago\/(\d+)$/, v: vistaLote, nav: 'propuestas', miga: 'Pagos / <b>Propuesta</b>' },
  { re: /^#\/analisis$/, v: vistaAnalisis, nav: 'analisis', miga: 'Datos / <b>Análisis de compras</b>' },
  { re: /^#\/guia$/, v: vistaGuia, nav: 'guia', miga: '<b>Guía de uso</b>' },
  { re: /^#\/admin$/, v: vistaAdmin, nav: 'admin', miga: 'Datos / <b>Configuración</b>' },
  { re: /^#\/cuenta$/, v: vistaMiCuenta, nav: '', miga: '<b>Mi cuenta</b>' },
];

function shell(ruta) {
  const a = ruta.nav;
  const it = (k, ic, t, cnt = '') => `<a href="#/${k}" class="${k === a ? 'activo' : ''}" ${k === a ? 'aria-current="page"' : ''}>${ICO[ic]}<span>${t}</span>${cnt}</a>`;
  const rol = { admin: 'Administrador', aprobador: 'Aprobador', carga: 'Carga', director: 'Director', consulta: 'Consulta' }[S.user.rol] || S.user.rol;
  const dir = esDirector();
  const arcaOk = S.arca && S.arca !== 'off';
  return `<div class="app">
    <aside class="side">
      <a class="brand" href="#/tablero"><img src="logo-negro.png" alt="Lucciano's"><span>Facturas de proveedores</span></a>
      <nav class="nav" aria-label="Secciones">
        ${dir ? `${it('propuestas', 'coin', 'Aprobar pagos', '<span class="cnt hot" data-cnt="pagos"></span>')}${it('pagos-resueltos', 'check', 'Ya resueltas')}${it('analisis-pagos', 'chart', 'Análisis de pagos')}<div class="grp-t">Ayuda</div>${it('guia', 'book', 'Cómo aprobar')}` : `
        ${it('tablero', 'home', 'Inicio')}
        <div class="grp-t">Facturas</div>
        ${it('bandeja', 'inbox', 'Para revisar', '<span class="cnt hot" data-cnt="revisar"></span>')}
        ${it('no-facturas', 'doc', 'No son facturas', '<span class="cnt" data-cnt="nofact"></span>')}
        ${puede('aprobador') ? it('shares', 'send', 'Enviar a Shares', '<span class="cnt" data-cnt="lista"></span>') : ''}
        ${it('facturas', 'doc', 'Todas las facturas')}
        <div class="grp-t">Pagos</div>
        ${it('pagos', 'calendar', 'Agenda de pagos')}
        ${puede('aprobador') ? it('propuestas', 'coin', 'Propuestas', '<span class="cnt" data-cnt="pagos"></span>') : ''}
        ${puede('admin') ? it('tesoreria', 'check', 'Pagos de Tesorería') : ''}
        ${puede('admin') ? it('analisis-pagos', 'chart', 'Análisis de pagos') : ''}
        <div class="grp-t">Datos</div>
        ${it('proveedores', 'users', 'Proveedores')}
        ${it('analisis', 'chart', 'Análisis de compras')}
        ${puede('admin') ? it('admin', 'gear', 'Configuración') : ''}
        <div class="grp-t">Ayuda</div>
        ${it('guia', 'book', 'Guía de uso')}`}
      </nav>
      <div class="me"><a class="av" href="#/cuenta" title="Mi cuenta">${esc(iniciales(S.user.nombre))}</a>
        <a class="who" href="#/cuenta"><b>${esc(S.user.nombre)}</b><small>${esc(rol)}</small></a>
        <div class="ibtns"><button class="ibtn" id="b-tema" title="Claro / oscuro" aria-label="Cambiar tema">${temaActual() === 'dark' ? ICO.sun : ICO.moon}</button><a class="ibtn" href="${PORTAL}" title="Volver al portal" aria-label="Volver al portal">${svgI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>')}</a></div></div>
    </aside>
    <div style="min-width:0">
      <header class="top"><img class="marca-m" src="logo-negro.png" alt="Lucciano's"><div class="crumbs">${ruta.miga}</div>
        ${dir ? '<span style="flex:1"></span>' : `<label class="buscar">${ICO.search}<input id="buscar-global" placeholder="Buscar…" aria-label="Buscar factura, proveedor o CUIT (Ctrl K)" title="Buscar factura, proveedor o CUIT (Ctrl K)"></label>
        <span style="flex:1"></span>`}${selectorSoc(a)}<button class="ibtn" id="b-actualizar" title="Actualizar" aria-label="Actualizar">${ICO.refresh}</button></header>
      <main id="vista" class="entra"><div class="vacio"><span class="cargando"></span></div></main>
    </div></div>
    <nav class="mnav" aria-label="Secciones">${dir ? `
      <a href="#/propuestas" class="${a === 'propuestas' ? 'activo' : ''}">${ICO.coin}Aprobar<span class="cnt hot" data-cnt="pagos"></span></a>
      <a href="#/pagos-resueltos" class="${a === 'pagos-resueltos' ? 'activo' : ''}">${ICO.check}Resueltas</a>
      <a href="#/analisis-pagos" class="${a === 'analisis-pagos' ? 'activo' : ''}">${ICO.chart}Análisis</a>
      <a href="#/guia" class="${a === 'guia' ? 'activo' : ''}">${ICO.book}Ayuda</a>` : `
      <a href="#/tablero" class="${a === 'tablero' ? 'activo' : ''}">${ICO.home}Inicio</a>
      <a href="#/bandeja" class="${a === 'bandeja' ? 'activo' : ''}">${ICO.inbox}Revisar<span class="cnt hot" data-cnt="revisar"></span></a>
      ${puede('aprobador') ? `<a href="#/shares" class="${a === 'shares' ? 'activo' : ''}">${ICO.send}Shares</a>` : ''}
      <a href="#/facturas" class="${a === 'facturas' ? 'activo' : ''}">${ICO.doc}Facturas</a>
      <a href="#/proveedores" class="${a === 'proveedores' ? 'activo' : ''}">${ICO.users}Proveed.</a>`}
    </nav>`;
}

// Contadores de la barra lateral (se cachean 60 s para no gastar lecturas de D1)
async function contadores(t = null) {
  try {
    if (esDirector()) {
      if (S.cnt && Date.now() - S.cnt.at < 60000) return pintarContadores(S.cnt);
      const r = await api('/api/pagos/resumen');
      S.cnt = { at: Date.now(), pagos: r.esperando || 0 };
      return pintarContadores(S.cnt);
    }
    if (!t) {
      if (S.cnt && Date.now() - S.cnt.at < 60000) return pintarContadores(S.cnt);
      t = await api('/api/tablero');
    }
    const rp = puede('aprobador') ? await api('/api/pagos/resumen').catch(() => ({})) : {};
    S.cnt = { at: Date.now(), revisar: t.por_estado?.excepcion?.n || 0, nofact: t.por_estado?.no_factura?.n || 0, lista: (t.por_estado?.lista?.n || 0) + (t.por_estado?.error_shares?.n || 0), pagos: rp.borradores || 0 };
    pintarContadores(S.cnt);
  } catch { /* no es crítico */ }
}
// Filtro propio de la pantalla abierta (si es una lista). En "Enviar a Shares" se filtran las filas de la tabla.
function filtroLocal() {
  const v = $('#vista');
  if (!v) return null;
  const inp = $('#q-nf', v) || $('#q', v);
  if (inp) return inp;
  if (/^#\/shares$/.test(location.hash) && $('tbody tr', v)) return { tabla: true };
  return null;
}
function pintarContadores(c) { $$('[data-cnt]').forEach(x => { const n = c[x.dataset.cnt]; x.textContent = n ? n : ''; }); }

async function router() {
  if (!S.token) return vistaLogin();
  if (S.pdfUrl) { URL.revokeObjectURL(S.pdfUrl); S.pdfUrl = null; S.pdfBytes = null; }
  // Links del portal con la sociedad (#/soc/<SIGLA>/<ruta>): se elige esa sociedad y se abre la ruta
  const ms = (location.hash || '').match(/^#\/soc\/([A-Z0-9]+)(\/.*)?$/);
  if (ms) {
    const sg = ms[1], tiene = (S.socs || []).some(s => s.sigla === sg);
    if (tiene && sg !== S.soc) { S.soc = sg; S.cnt = null; S.cuentas = null; S.cuentasExt = null; try { localStorage.setItem('facturas_soc', sg); } catch { /* sin storage */ } }
    location.replace('#' + (tiene && ms[2] ? ms[2] : (esExt() ? '/x/inicio' : '/tablero')));
    return;
  }
  // Tesorería: solo su pantalla de pagos (todas sus sociedades juntas, sin selector)
  if (esTesoreria()) return routerTeso(location.hash || '#/tesoreria');
  // Multi-país: la moneda de los importes es la de la sociedad elegida; con una de afuera se usan las pantallas #/x/...
  ponerMoneda(monedaSoc(S.soc));
  if (esExt()) return routerExt(location.hash || '#/x/inicio');   // lo que no es de afuera (ej. #/tablero) vuelve al Inicio de la sociedad
  if (/^#\/x\//.test(location.hash)) { location.replace('#/tablero'); return; }
  const h = location.hash || (esDirector() ? '#/propuestas' : '#/tablero');
  const r = RUTAS.find(x => x.re.test(h)) || RUTAS[0];
  // El Director solo ve aprobación de pagos, facturas (lectura), la guía y su cuenta
  if (esDirector() && (!['propuestas', 'pagos-resueltos', 'analisis-pagos', 'guia', ''].includes(r.nav) || /^#\/(propuesta\/|pagos-ajustes)/.test(h))) { location.replace('#/propuestas'); return; }
  const m = h.match(r.re) || [];
  $('#app').innerHTML = shell(r);
  $('#b-actualizar').onclick = actualizar;
  $('#b-tema').onclick = alternarTema;
  conectarSelector();
  const bg = $('#buscar-global');
  if (bg) bg.onkeydown = (e) => {
    if (e.key !== 'Enter' || !bg.value.trim()) return;
    const q = bg.value.trim();
    if (/^#?\d{1,6}$/.test(q)) { location.hash = '#/factura/' + q.replace('#', ''); return; }
    if (filtroLocal()) return;   // en una lista, filtra mientras se escribe (no sale de la pantalla)
    sessionStorage.setItem('facturas_q', q);
    if (location.hash === '#/facturas') router(); else location.hash = '#/facturas';
  };
  if (bg) bg.oninput = () => {
    const f = filtroLocal();
    if (!f) return;
    if (f.tabla) { const q = bg.value.trim().toLowerCase(); $$('#vista tbody tr').forEach(tr => tr.classList.toggle('hidden', !!q && !(tr.textContent + ' ' + $$('input', tr).map(i => i.value).join(' ')).toLowerCase().includes(q))); return; }
    f.value = bg.value; f.dispatchEvent(new Event('input'));
  };
  S.vista = h;
  window.scrollTo(0, 0);
  if (r.nav !== 'tablero' || esDirector()) contadores();
  try { await r.v($('#vista'), ...m.slice(1)); }
  catch (e) { if (S.token && $('#vista')) { $('#vista').innerHTML = `<div class="panel panel-pad"><h2>No se pudo cargar</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-acento" id="b-reint">${ICO.refresh}Reintentar</button></div>`; $('#b-reint').onclick = router; } }
  // Buscador de arriba: en las listas filtra la lista abierta; en el resto busca en todas las facturas
  const bgp = $('#buscar-global');
  if (bgp && S.vista === h) bgp.placeholder = filtroLocal() ? 'Filtrar esta lista…' : 'Buscar…';
}

// ---- Actualizar: trae datos frescos y, si hay una versión nueva de la app, la carga ----
async function actualizar() {
  const b = $('#b-actualizar');
  if (b) b.classList.add('girando');
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) {
      await reg.update().catch(() => null);
      if (reg.waiting || reg.installing) { location.reload(); return; }
    }
    S.cnt = null; S.cuentas = null;
    await router();
    toast('Actualizado');
  } finally { const x = $('#b-actualizar'); if (x) x.classList.remove('girando'); }
}

// ---- App instalable (celular) ----
const esStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.instalar = e; $$('[data-instalar]').forEach(x => pintarInstalar(x)); });
window.addEventListener('appinstalled', () => { S.instalar = null; toast('Listo: la app quedó en tu pantalla de inicio'); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => null));
}
// Tarjeta "Instalar en el celular" (Mi cuenta, guía y aviso del Director)
function pintarInstalar(el) {
  if (esStandalone()) { el.innerHTML = `<p class="con-ico">${ICO.check}Ya la estás usando como app instalada.</p>`; return; }
  if (S.instalar) {
    el.innerHTML = `<p class="muted">Queda con el logo de Lucciano's en tu pantalla de inicio y abre directo, sin el navegador.</p><button class="btn btn-acento" data-btn-instalar>${ICO.phone}Instalar la app</button>`;
    $('[data-btn-instalar]', el).onclick = async () => { const p = S.instalar; S.instalar = null; p.prompt(); await p.userChoice.catch(() => null); pintarInstalar(el); };
    return;
  }
  el.innerHTML = esIOS()
    ? `<p class="muted">En el iPhone, abrí la app en <b>Safari</b>, tocá el botón <b>Compartir</b> (el cuadrado con la flecha para arriba) y elegí <b>“Agregar a inicio”</b>.</p>`
    : `<p class="muted">Abrí la app en <b>Chrome</b> desde el celular, tocá el menú <b>⋮</b> y elegí <b>“Instalar app”</b> o <b>“Agregar a la pantalla principal”</b>.</p>`;
}
const bloqueInstalar = () => `<div class="panel panel-pad" style="max-width:560px"><h2 style="margin-bottom:8px">Instalar en el celular</h2><div data-instalar></div></div>`;
function montarInstalar(root = document) { $$('[data-instalar]', root).forEach(x => pintarInstalar(x)); }

async function iniciar() {
  if (await canjearAcceso() === 'redirigiendo') return;
  if (!S.token) return vistaLogin();
  try {
    const r = await api('/api/yo');
    S.user = r.usuario; S.arca = r.arca_modo;
    // Multi-país: sociedades que ve la persona; se recuerda la última elegida
    S.socs = r.sociedades && r.sociedades.length ? r.sociedades : [{ sigla: 'ARGENTINA', nombre: 'Argentina' }];
    let guardada = null; try { guardada = localStorage.getItem('facturas_soc'); } catch { /* sin storage */ }
    S.soc = S.socs.some(s => s.sigla === guardada) ? guardada : S.socs[0].sigla;
  } catch { return vistaLogin(); }
  if (!esExt()) cuentas().catch(() => null);
  // Nombres de las personas: si es la primera vez (o cambió alguno), se redibuja la pantalla cuando llegan
  const sinNombres = !Object.keys(PERSONAS).length;
  cargarPersonas(() => { if (sinNombres) router(); });
  await router();
  if (!esDirector() && !esExt()) bienvenida();
}
window.addEventListener('hashchange', router);
let _pdfResize;
window.addEventListener('resize', () => { clearTimeout(_pdfResize); _pdfResize = setTimeout(() => { if ($('#pdf-paginas') && S.pdfBytes) mostrarPdf(); }, 250); });
document.addEventListener('DOMContentLoaded', iniciar);

// Atajos: Ctrl K busca; en "Para revisar" J/K se mueven, Enter abre, / busca
// ---------------------------------------------------------------------------
//  Calendario propio para los campos de fecha (el del navegador no respeta la letra ni los colores del sistema).
//  En la compu reemplaza al nativo; en el celular se deja el del teléfono, que es más cómodo.
// ---------------------------------------------------------------------------
const CAL_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function cerrarCalendario() { $('#cal-pop')?.remove(); document.removeEventListener('mousedown', calFuera, true); window.removeEventListener('scroll', cerrarCalendario, true); window.removeEventListener('resize', cerrarCalendario); }
function calFuera(e) { if (!e.target.closest('#cal-pop') && !e.target.closest('input[type="date"]')) cerrarCalendario(); }
function abrirCalendario(inp) {
  cerrarCalendario();
  const hoy = new Date().toLocaleDateString('sv-SE');
  const sel = /^\d{4}-\d{2}-\d{2}$/.test(inp.value) ? inp.value : '';
  let ver = new Date((sel || hoy).slice(0, 7) + '-01T12:00:00');
  const pop = document.createElement('div');
  pop.id = 'cal-pop'; pop.className = 'cal-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Elegir fecha');
  document.body.appendChild(pop);
  const fuera = (iso) => (inp.min && iso < inp.min) || (inp.max && iso > inp.max);
  const elegir = (iso) => { inp.value = iso; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); cerrarCalendario(); inp.focus(); };
  const pintar = () => {
    const y = ver.getFullYear(), m = ver.getMonth();
    const ini = new Date(y, m, 1, 12), corr = (ini.getDay() + 6) % 7;   // la semana empieza el lunes
    const dias = [];
    for (let i = 0; i < 42; i++) { const d = new Date(y, m, 1 - corr + i, 12); dias.push(d); }
    pop.innerHTML = `<div class="cal-cab"><button type="button" class="cal-nav" data-n="-1" aria-label="Mes anterior">‹</button><b>${CAL_MESES[m]} ${y}</b><button type="button" class="cal-nav" data-n="1" aria-label="Mes siguiente">›</button></div>
      <div class="cal-sem">${['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'].map(d => `<span>${d}</span>`).join('')}</div>
      <div class="cal-dias">${dias.map(d => { const iso = d.toLocaleDateString('sv-SE'); return `<button type="button" data-d="${iso}" class="${d.getMonth() !== m ? 'otro' : ''} ${iso === hoy ? 'hoy' : ''} ${iso === sel ? 'sel' : ''}" ${fuera(iso) ? 'disabled' : ''}>${d.getDate()}</button>`; }).join('')}</div>
      <div class="cal-pie"><button type="button" class="btn-link" data-hoy ${fuera(hoy) ? 'disabled' : ''}>Hoy</button>${inp.required ? '' : '<button type="button" class="btn-link muted" data-borrar>Borrar</button>'}</div>`;
    $$('.cal-nav', pop).forEach(b => b.onclick = () => { ver = new Date(ver.getFullYear(), ver.getMonth() + Number(b.dataset.n), 1, 12); pintar(); });
    $$('[data-d]', pop).forEach(b => b.onclick = () => elegir(b.dataset.d));
    const bh = $('[data-hoy]', pop); if (bh) bh.onclick = () => elegir(hoy);
    const bb = $('[data-borrar]', pop); if (bb) bb.onclick = () => elegir('');
  };
  pintar();
  const r = inp.getBoundingClientRect(), alto = pop.offsetHeight, ancho = pop.offsetWidth;
  const arriba = r.bottom + alto + 8 > window.innerHeight && r.top - alto - 8 > 0;
  pop.style.top = `${arriba ? r.top - alto - 6 : r.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8))}px`;
  setTimeout(() => { document.addEventListener('mousedown', calFuera, true); window.addEventListener('scroll', cerrarCalendario, true); window.addEventListener('resize', cerrarCalendario); }, 0);
}
const CAL_PROPIO = window.matchMedia?.('(pointer: fine)').matches;
document.addEventListener('click', (e) => {
  if (!CAL_PROPIO) return;
  const inp = e.target.closest?.('input[type="date"]');
  if (!inp || inp.disabled || inp.readOnly) return;
  e.preventDefault();
  if ($('#cal-pop')) cerrarCalendario(); else abrirCalendario(inp);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#cal-pop')) { cerrarCalendario(); return; }
  if (CAL_PROPIO && e.target.matches?.('input[type="date"]') && (e.key === 'F4' || (e.altKey && e.key === 'ArrowDown'))) { e.preventDefault(); abrirCalendario(e.target); }
}, true);

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { const b = $('#buscar-global'); if (b) { e.preventDefault(); b.focus(); b.select(); } return; }
  if (location.hash !== '#/bandeja' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || !$('#modal').hidden) return;
  const filas = $$('.cola .qi');
  if (!filas.length) return;
  let i = filas.findIndex(x => x.classList.contains('sel'));
  if (e.key === 'j' || e.key === 'ArrowDown') i = Math.min(filas.length - 1, i + 1);
  else if (e.key === 'k' || e.key === 'ArrowUp') i = Math.max(0, i - 1);
  else if (e.key === 'Enter' && i >= 0) { location.hash = filas[i].getAttribute('href'); return; }
  else if (e.key === '/') { e.preventDefault(); $('#q')?.focus(); return; }
  else return;
  e.preventDefault();
  filas.forEach((x, k) => x.classList.toggle('sel', k === i));
  filas[i].scrollIntoView({ block: 'nearest' });
});

// ---------------------------------------------------------------------------
//  Inicio
// ---------------------------------------------------------------------------
async function vistaTablero(el) {
  const [t, ult, exc] = await Promise.all([api('/api/tablero'), api('/api/facturas?limite=6&orden=id').catch(() => ({ facturas: [] })),
    api('/api/facturas?estado=excepcion&limite=500&orden=id').catch(() => ({ facturas: [] }))]);
  contadores(t);
  const pe = (k) => t.por_estado[k] || { n: 0, monto: 0 };
  const pct = t.automatico_mes.pct;
  const nRev = pe('excepcion').n, nLeyendo = pe('recibida').n + pe('leyendo').n, nErr = pe('error_shares').n;
  const hora = new Date().getHours();
  const saludo = hora < 13 ? 'Buen día' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';
  const hoyTxt = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  // Motivos agrupados en criollo: cada factura cuenta UNA vez, por su motivo principal (igual que en "Para revisar")
  const grupos = {};
  for (const f of exc.facturas || []) {
    const m = motivoPrincipal(f);
    if (m.g === 'lectura') continue;
    const g = grupos[m.g] = grupos[m.g] || { ...m, t: m.grupoT || GRUPOS[m.g]?.t || m.t, n: 0, cods: [] };
    g.n++;
    const c = (m.codigos || [])[0];
    if (c && !g.cods.includes(c)) g.cods.push(c);
  }
  const lg = Object.entries(grupos).sort((a, b) => b[1].n - a[1].n);
  const maxG = Math.max(1, ...lg.map(([, g]) => g.n));
  const lect = t.lectura_mes || {};
  const totLect = Object.values(lect).reduce((a, b) => a + b, 0) || 1;
  const pLect = (k) => Math.round(100 * (lect[k] || 0) / totLect);
  const tonoVar = (tono) => tono === 'acc' ? ['accent-soft', 'accent-ink', 'accent'] : [tono + '-bg', tono, tono];

  el.innerHTML = `
    <div class="encabezado">
      <div><h1>${saludo}, ${esc(String(S.user.nombre).split(' ')[0])}</h1><p>${esc(hoyTxt.charAt(0).toUpperCase() + hoyTxt.slice(1))} · el mail se revisa automáticamente cada 15 minutos</p></div>
      <div class="acciones"><button class="btn" id="b-procesar" title="Revisa la casilla en el momento y lee lo que haya entrado">${ICO.mail}Revisar el mail</button><button class="btn btn-negro" id="b-subir">${ICO.upload}Subir factura</button></div>
    </div>
    <section class="hero ${nRev ? '' : 'tranqui'}">
      <div><span class="et">Para revisar ahora</span>
        <h2>${nRev ? `${nRev} ${nRev === 1 ? 'factura requiere' : 'facturas requieren'} revisión` : 'No hay facturas pendientes de revisión'}</h2>
        <p>${nRev ? 'El resto se procesó automáticamente. Conviene comenzar por los proveedores nuevos: una vez confirmados, sus próximas facturas se procesan sin intervención.' : 'Todas las facturas recibidas superaron los controles. Las que están listas pueden enviarse desde “Enviar a Shares”.'}</p>
        ${lg.length ? `<div class="motivos">${lg.map(([, g]) => `<span>${g.n} · ${esc(g.t.toLowerCase())}</span>`).join('')}</div>` : ''}</div>
      <div class="lado"><span class="grande">${nRev}</span>${nRev ? `<a class="btn btn-acento btn-grande" href="#/bandeja">Empezar a revisar ${ICO.arrow}</a>` : puede('aprobador') && pe('lista').n ? `<a class="btn btn-acento btn-grande" href="#/shares">Ver listas para Shares ${ICO.arrow}</a>` : ''}</div>
    </section>
    <nav class="panel recorrido" aria-label="Recorrido de las facturas">
      <a href="#/facturas"><h3>Recibidas hoy</h3><div class="v">${t.recibidas_hoy}</div><div class="s">${t.recibidas_mes} en el mes</div></a>
      <a href="#/facturas" data-estado="recibida"><h3>Leyendo</h3><div class="v">${nLeyendo}</div><div class="s">tardan 1–2 minutos</div></a>
      <a href="#/bandeja" class="${nRev ? 'act' : ''}"><h3>Para revisar</h3><div class="v">${nRev}</div><div class="s">${$$corto(pe('excepcion').monto)}</div></a>
      <a href="${puede('aprobador') ? '#/shares' : '#/facturas'}" class="bien"><h3>Listas para Shares</h3><div class="v">${pe('lista').n}</div><div class="s">${$$corto(pe('lista').monto)}</div></a>
      <a href="${nErr ? '#/shares' : '#/facturas'}" class="${nErr ? 'mal' : ''}"><h3>Cargadas en el mes</h3><div class="v">${t.cargadas_mes}</div><div class="s">${nErr ? `${nErr} con error de Shares` : `${pe('cargada').n} en total`}</div></a>
    </nav>
    <div class="kpis">
      <div class="kpi"><div class="et">Sin intervención</div><div class="val">${pct === null ? '—' : pct + '%'}</div><div class="sub">${t.automatico_mes.ok} de ${t.automatico_mes.total} en el mes · meta 80–90%<br><a href="#/proveedores" style="color:inherit">${t.proveedores_configurados} proveedores se leen automáticamente</a></div>
        <div class="medidor"><i style="width:${pct || 0}%;background:var(--accent)"></i><b style="left:80%"></b><b style="left:90%"></b></div></div>
      <div class="kpi" title="Cada factura cargada suma según cómo entró: sola ${String(TIEMPOS.manual - TIEMPOS.auto).replace('.', ',')} min ahorrados (${TIEMPOS.manual} manual − ${String(TIEMPOS.auto).replace('.', ',')}) · revisada ${TIEMPOS.manual - TIEMPOS.revisada} min (${TIEMPOS.manual} − ${TIEMPOS.revisada})"><div class="et">Tiempo ahorrado</div><div class="val">${fmtDuracion(ahorro(t.cargadas_mes, t.cargadas_solas_mes))}</div>
        <div class="sub">este mes · ${fmtDuracion(ahorro(t.cargadas_total ?? pe('cargada').n, t.cargadas_solas_total))} desde el inicio<br>~${t.cargadas_mes ? String(+(ahorro(t.cargadas_mes, t.cargadas_solas_mes) / t.cargadas_mes).toFixed(1)).replace('.', ',') : '—'} min por factura cargada</div></div>
      <a class="kpi" href="#/facturas" data-orden="vto"><div class="et">Vencen en 7 días</div><div class="val">${$$corto(t.vencen_7_dias.monto)}</div><div class="sub">${plu(t.vencen_7_dias.n, 'factura', 'facturas')}</div></a>
      <div class="kpi"><div class="et">Lectura del mes</div><div class="val">${Object.values(lect).reduce((a, b) => a + b, 0)}</div><div class="sub">${lect.plantilla || 0} por configuración · ${lect.reglas || 0} reglas · ${lect.ia || 0} IA</div>
        <div class="medidor"><i style="width:${pLect('plantilla')}%;background:var(--accent)"></i><i style="width:${pLect('reglas')}%;background:var(--info)"></i><i style="width:${pLect('ia')}%;background:var(--warn)"></i></div></div>
    </div>
    <div class="dos">
      <div class="panel"><div class="panel-titulo"><h2>Qué está trabando</h2><span class="ayuda">seleccioná un motivo para ver las facturas</span></div>
        ${lg.length ? `<ul class="traba">${lg.map(([k, g]) => { const [bg, fg, bar] = tonoVar(g.tono); return `<li data-grupo="${k}" tabindex="0"><span class="ico" style="background:var(--${bg});color:var(--${fg})">${ICO[g.ico]}</span>
          <div><div class="t">${esc(g.t)}</div><div class="d">${esc(g.cods.map(c => motivo(c).t).join(' · '))}</div><div class="barrita"><i style="width:${Math.round(100 * g.n / maxG)}%;background:var(--${bar})"></i></div></div><span class="n">${g.n}</span></li>`; }).join('')}</ul>`
        : `<div class="vacio"><span class="grande">Nada trabado</span>No hay excepciones abiertas.</div>`}</div>
      <div class="panel"><div class="panel-titulo"><h2>Últimas que entraron</h2><a class="btn btn-ghost btn-chico" href="#/facturas">Ver todas</a></div>
        ${ult.facturas.length ? `<ul class="feed">${ult.facturas.map(f => `<li data-id="${f.id}" tabindex="0">${cuad(nombreProv(f))}<div style="min-width:0"><div class="t">${esc(nombreProv(f))}</div><div class="d">${esc(TIPOS[f.tipo_cbte_arca] || '')} ${nroCbte(f)} · ${esc(METODOS[f.lector_metodo] || 'sin leer')}</div></div>
          <div class="r"><b>${f.total != null ? $$m(f.total) : '—'}</b>${badgeEstado(f.estado)}</div></li>`).join('')}</ul>` : '<div class="vacio">Todavía no se recibieron facturas.</div>'}</div>
    </div>`;
  $('#b-subir').onclick = modalSubir;
  if (puede('aprobador')) api('/api/pagos/resumen').then(rp => {
    const txt = [rp.esperando ? `${plu(rp.esperando, 'propuesta', 'propuestas')} esperando al Director` : '', rp.por_pagar ? `${plu(rp.por_pagar, 'pago aprobado pendiente', 'pagos aprobados pendientes')}` : '', rp.borradores ? `${plu(rp.borradores, 'borrador', 'borradores')}` : ''].filter(Boolean);
    const hero = $('.hero', el);
    if (txt.length && hero && !$('.aviso-pagos', el)) hero.insertAdjacentHTML('afterend', `<a class="panel panel-pad aviso-pagos" href="#/propuestas">${ICO.coin}<span><b>Pagos:</b> ${esc(txt.join(' · '))}</span>${ICO.arrow}</a>`);
  }).catch(() => null);
  const bp = $('#b-procesar');
  bp.onclick = () => conBoton(bp, async () => { const r = await api('/api/lector/disparar', { method: 'POST' }); toast(r.mensaje, !r.ok); if (r.nuevas) { S.cnt = null; setTimeout(() => { if (location.hash === '#/tablero' || !location.hash) router(); }, 1500); } });
  $$('.traba li', el).forEach(li => li.onclick = li.onkeydown = (e) => { if (e.type === 'keydown' && e.key !== 'Enter') return; sessionStorage.setItem('bandeja_grupo', li.dataset.grupo); location.hash = '#/bandeja'; });
  $$('.feed li', el).forEach(li => li.onclick = li.onkeydown = (e) => { if (e.type === 'keydown' && e.key !== 'Enter') return; location.hash = '#/factura/' + li.dataset.id; });
  $$('[data-orden]', el).forEach(a => a.onclick = () => sessionStorage.setItem('facturas_orden', a.dataset.orden));
  $$('[data-estado]', el).forEach(a => a.onclick = () => sessionStorage.setItem('facturas_estado', a.dataset.estado));
}

function modalSubir() {
  modal(`<h2>Subir factura</h2><p class="muted">Para facturas que no ingresaron por correo. Siguen el mismo circuito: lectura, constatación en ARCA y controles.</p>
    <label class="drop" id="drop"><input type="file" accept="application/pdf" multiple hidden id="f-pdf">${ICO.upload}<span>Arrastrá los PDF a esta área o <u>elegilos</u></span><small class="muted">Hasta 15 MB cada uno</small></label>
    <div id="sub-res" class="small" style="margin-top:12px;display:flex;flex-direction:column;gap:6px"></div>`, {
    alMontar: (el) => {
      const drop = $('#drop', el), inp = $('#f-pdf', el), res = $('#sub-res', el);
      const subir = async (files) => {
        for (const file of files) {
          if (file.type !== 'application/pdf') { res.insertAdjacentHTML('beforeend', `<div class="linea-res mal">${ICO.x}${esc(file.name)}: no es PDF</div>`); continue; }
          if (file.size > 15e6) { res.insertAdjacentHTML('beforeend', `<div class="linea-res mal">${ICO.x}${esc(file.name)}: supera 15 MB</div>`); continue; }
          const linea = document.createElement('div');
          linea.innerHTML = `<span class="cargando"></span> ${esc(file.name)} — subiendo…`;
          res.appendChild(linea);
          try {
            const b64 = await new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = err; fr.readAsDataURL(file); });
            const r = await api('/api/facturas/subir', { method: 'POST', body: { archivo_nombre: file.name, pdf_base64: b64 } });
            linea.className = 'linea-res bien'; linea.innerHTML = `${ICO.check}${esc(file.name)} → <a href="#/factura/${r.id}">#${r.id}</a> ${badgeEstado(r.estado)} <span class="muted">${esc(r.lector?.ok ? 'el lector ya se inició' : 'se procesará en el próximo ciclo del lector')}</span>`;
          } catch (e) { linea.className = 'linea-res mal'; linea.innerHTML = `${ICO.x}${esc(file.name)}: ${esc(e.message)}`; }
        }
      };
      inp.onchange = () => subir([...inp.files]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('sobre'); };
      drop.ondragleave = () => drop.classList.remove('sobre');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('sobre'); subir([...e.dataTransfer.files]); };
    },
  });
}

// ---------------------------------------------------------------------------
//  Para revisar (cola de trabajo) y listado de facturas
// ---------------------------------------------------------------------------
function chipsExc(s, max = 2) {
  if (!s) return '';
  const vistos = new Set(), lista = [];
  for (const x of s.split(',')) { const [c, sev] = x.split(':'); if (vistos.has(c)) continue; vistos.add(c); lista.push({ c, sev, m: motivo(c) }); }
  lista.sort((a, b) => (a.sev === 'critica' ? 0 : 1) - (b.sev === 'critica' ? 0 : 1) || a.m.orden - b.m.orden);
  const ver = lista.slice(0, max), resto = lista.slice(max);
  return `<div class="chips">${ver.map(({ c, sev, m }) => `<span class="badge ${sev === 'critica' ? 'b-critica' : TONO_BADGE[m.tono]}" title="${esc(c + ' · ' + m.d)}">${esc(m.t)}</span>`).join('')}${resto.length ? `<span class="tag" title="${esc(resto.map(x => x.m.t).join(' · '))}">+${resto.length}</span>` : ''}</div>`;
}
function filasFacturas(lista, { conExc = true } = {}) {
  if (!lista.length) return `<tr><td colspan="8" class="vacio">No hay facturas para mostrar.</td></tr>`;
  return lista.map(f => `<tr class="click" data-id="${f.id}">
    <td><div class="prov">${cuad(nombreProv(f))}<div><b>${esc(nombreProv(f))}</b><small class="mono">${f.cuit_emisor ? fmtCuit(f.cuit_emisor) + ' · ' : ''}#${f.id}</small></div></div></td>
    <td>${badgeEstado(f.estado)}<small class="sub-celda">recibida ${fmtFH(f.recibido_at)}</small></td>
    <td class="mono">${esc(TIPOS[f.tipo_cbte_arca] || '')} ${nroCbte(f)}</td>
    <td class="mono">${fmtF(f.fecha_emision)}${f.fecha_vto ? `<small class="sub-celda">vence ${fmtF(f.fecha_vto)}</small>` : ''}</td>
    <td class="num"><b>${f.moneda && f.moneda !== 'PES' ? esc(f.moneda) + ' ' : ''}${$$m(f.total)}</b></td>
    ${conExc ? `<td class="celda-motivos">${f.estado === 'rechazada' && f.rechazo_motivo ? `<div class="small muted con-ico motivo-rech">${ICO.info}${esc(f.rechazo_motivo)}</div>` : chipsExc(f.excepciones)}${!f.excepciones && f.error_proceso && !['lista', 'cargada'].includes(f.estado) ? `<div class="small muted" title="${esc(f.error_proceso)}">${esc(String(f.error_proceso).slice(0, 60))}…</div>` : ''}</td>` : ''}
  </tr>`).join('');
}
function encabezadoFacturas(conExc = true) {
  return `<tr><th>Proveedor</th><th>Estado</th><th>Comprobante</th><th>Emisión</th><th class="num">Total</th>${conExc ? '<th>Motivos</th>' : ''}</tr>`;
}
function guardarCola(ids) { try { sessionStorage.setItem('cola_ids', JSON.stringify(ids)); } catch { } }
function leerCola() { try { return JSON.parse(sessionStorage.getItem('cola_ids') || '[]'); } catch { return []; } }

async function vistaBandeja(el) {
  let grupo = sessionStorage.getItem('bandeja_grupo') || 'todas';
  el.innerHTML = `<div class="encabezado"><div><h1>Para revisar</h1><p>Solo lo que necesita a una persona, agrupado por lo que hay que hacer. Lo repetido, lo que ya está en Shares, lo que no es factura y lo emitido a otro CUIT se archiva automáticamente (<a href="#/facturas" id="ver-archivadas">ver archivadas</a>).</p></div>
    <div class="acciones">${puede('aprobador') ? `<button class="btn" id="b-reval">${ICO.refresh}Revalidar todas</button>` : ''}<button class="btn btn-negro" id="b-subir">${ICO.upload}Subir factura</button></div></div>
    <div class="seg" role="tablist" id="seg"></div>
    <div class="panel">
      <div class="cola-bar"><label class="campo-buscar">${ICO.search}<input id="q" placeholder="Buscar proveedor, CUIT, número o #id" aria-label="Buscar"></label>
        <div class="teclas"><span><kbd>J</kbd><kbd>K</kbd>moverse</span><span><kbd>Enter</kbd>abrir</span><span><kbd>/</kbd>buscar</span></div></div>
      <div class="cola" id="cola"><div class="vacio"><span class="cargando"></span></div></div>
      <div class="paginacion" id="pg"></div></div>`;
  let todas = [];
  const pintar = () => {
    const q = $('#q').value.trim().toLowerCase();
    const conM = todas.map(f => ({ f, m: motivoPrincipal(f) }));
    const cuenta = {};
    conM.forEach(x => { cuenta[x.m.g] = (cuenta[x.m.g] || 0) + 1; });
    const nExc = conM.filter(x => x.m.g !== 'lectura').length;
    if (grupo !== 'todas' && !cuenta[grupo]) grupo = 'todas';
    const segs = [['todas', 'Todas', nExc], ...Object.entries(GRUPOS).filter(([k]) => cuenta[k]).sort((a, b) => a[1].orden - b[1].orden).map(([k, g]) => [k, g.t, cuenta[k]])];
    $('#seg').innerHTML = segs.map(([k, t, n]) => `<button class="${grupo === k ? 'on' : ''}" data-g="${k}" role="tab" aria-selected="${grupo === k}">${esc(t)}<b>${n}</b></button>`).join('');
    $$('#seg button').forEach(b => b.onclick = () => { grupo = b.dataset.g; sessionStorage.setItem('bandeja_grupo', grupo); pintar(); });
    const lista = conM.filter(x => (grupo === 'todas' ? x.m.g !== 'lectura' : x.m.g === grupo))
      .filter(({ f }) => !q || [nombreProv(f), f.cuit_emisor, String(f.numero ?? ''), '#' + f.id, String(f.id)].some(v => String(v || '').toLowerCase().includes(q.replace(/-/g, ''))));
    guardarCola(lista.map(x => x.f.id));
    $('#cola').innerHTML = lista.length ? lista.map(({ f, m }, i) => `<a class="qi ${i === 0 ? 'sel' : ''}" href="#/factura/${f.id}">
      <span class="sev ${m.tono}"></span>${cuad(nombreProv(f))}
      <div style="min-width:0"><div class="t">${esc(nombreProv(f))}</div><div class="d mono">${esc(TIPOS[f.tipo_cbte_arca] || '')} ${nroCbte(f)} · ${fmtCuit(f.cuit_emisor)}</div></div>
      <div class="porque"><span class="badge ${TONO_BADGE[m.tono]}">${esc(m.titulo)}${m.extra ? ` +${m.extra}` : ''}</span><small>${esc(m.d)}</small></div>
      <div class="monto">${f.total != null ? (f.moneda && f.moneda !== 'PES' ? esc(f.moneda) + ' ' : '') + $$m(f.total) : '—'}<small>${f.fecha_emision ? 'emitida ' + fmtF(f.fecha_emision) : 'recibida ' + fmtFH(f.recibido_at)}</small></div>
      <span class="btn btn-chico ir">Revisar ${ICO.arrow}</span></a>`).join('')
      : `<div class="vacio"><span class="grande">${q ? 'Sin resultados' : 'Sin pendientes'}</span>${q ? 'Probá con otro criterio de búsqueda.' : 'No hay facturas pendientes de revisión.'}</div>`;
    const tot = lista.reduce((a, x) => a + (Number(x.f.total) || 0), 0);
    $('#pg').innerHTML = `<span>${plu(lista.length, 'factura', 'facturas')} · ${$$m(tot)}</span>${cuenta.lectura && grupo !== 'lectura' ? `<span>${cuenta.lectura} todavía leyéndose</span>` : ''}`;
  };
  const cargar = async () => {
    const r = await api('/api/facturas?' + new URLSearchParams({ estado: 'excepcion,recibida,leyendo', limite: 500, orden: 'id' }));
    todas = r.facturas;
    pintar();
  };
  let deb;
  $('#q').oninput = () => { clearTimeout(deb); deb = setTimeout(pintar, 120); };
  $('#b-subir').onclick = modalSubir;
  $('#ver-archivadas').onclick = () => sessionStorage.setItem('facturas_estado', 'rechazada');
  const br = $('#b-reval');
  if (br) br.onclick = () => conBoton(br, async () => {
    // De a 4 facturas por pedido, mostrando el avance (cada una consulta ARCA y Shares)
    let desde = 0, hechas = 0, total = null;
    const txt = br.innerHTML;
    try {
      for (;;) {
        const r = await api('/api/facturas/revalidar', { method: 'POST', body: { desde_id: desde, lote: 4 } });
        hechas += r.revalidadas; desde = r.siguiente_id;
        total = total ?? hechas + r.quedan;
        br.innerHTML = `${ICO.refresh}Revalidando ${hechas} de ${total}…`;
        if (!r.quedan || !r.revalidadas) break;
      }
      toast(`Revalidadas: ${hechas}`);
    } finally { br.innerHTML = txt; }
    S.cnt = null; contadores(); await cargar();
  });
  await cargar();
}

async function vistaFacturas(el) {
  const q0 = sessionStorage.getItem('facturas_q') || '', ord0 = sessionStorage.getItem('facturas_orden') || 'id', est0 = sessionStorage.getItem('facturas_estado') || '';
  ['facturas_q', 'facturas_orden', 'facturas_estado'].forEach(k => sessionStorage.removeItem(k));
  el.innerHTML = `<div class="encabezado"><div><h1>Todas las facturas</h1><p>Registro completo de las facturas recibidas, con acceso al PDF original.</p></div>
    <div class="acciones"><button class="btn" id="b-csv">${ICO.doc}Exportar CSV</button><button class="btn btn-negro" id="b-subir">${ICO.upload}Subir factura</button></div></div>
    <div class="panel"><div class="filtros">
      <div class="campo ancho"><label for="q">Buscar</label><input id="q" placeholder="Proveedor, CUIT, número, #id, remitente" value="${esc(q0)}"></div>
      <div class="campo"><label for="est">Estado</label><select id="est"><option value="">Todos</option>${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}" ${k === est0 ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="campo"><label for="desde">Emisión desde</label><input type="date" id="desde"></div>
      <div class="campo"><label for="hasta">Hasta</label><input type="date" id="hasta"></div>
      <div class="campo"><label for="ord">Orden</label><select id="ord"><option value="id">Más recientes</option><option value="vto" ${ord0 === 'vto' ? 'selected' : ''}>Por vencimiento</option></select></div>
    </div><div class="tabla-wrap"><table><thead>${encabezadoFacturas()}</thead><tbody id="tb"></tbody></table></div>
    <div class="paginacion"><span id="pg-info"></span><span class="acciones"><button class="btn btn-chico" id="ant">${ICO.back}Anterior</button><button class="btn btn-chico" id="sig">Siguiente ${ICO.arrow}</button></span></div></div>`;
  let pagina = 1;
  const params = (lim = 50) => {
    const p = new URLSearchParams({ limite: lim, pagina, orden: $('#ord').value });
    for (const [k, id] of [['q', 'q'], ['estado', 'est'], ['desde', 'desde'], ['hasta', 'hasta']]) if ($('#' + id).value.trim()) p.set(k, $('#' + id).value.trim());
    return p;
  };
  const cargar = async () => {
    const r = await api('/api/facturas?' + params());
    $('#tb').innerHTML = filasFacturas(r.facturas);
    guardarCola(r.facturas.map(f => f.id));
    const hasta = Math.min(r.pagina * r.limite, r.total);
    $('#pg-info').textContent = `${r.total ? (r.pagina - 1) * r.limite + 1 : 0}–${hasta} de ${r.total} · ${$$m(r.monto)}`;
    $('#ant').disabled = r.pagina <= 1; $('#sig').disabled = hasta >= r.total;
    $$('#tb tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/factura/' + tr.dataset.id; });
  };
  let deb;
  const reset = () => { pagina = 1; cargar(); };
  $('#q').oninput = () => { clearTimeout(deb); deb = setTimeout(reset, 300); };
  ['est', 'desde', 'hasta', 'ord'].forEach(id => $('#' + id).onchange = reset);
  $('#ant').onclick = () => { pagina--; cargar(); };
  $('#sig').onclick = () => { pagina++; cargar(); };
  $('#b-subir').onclick = modalSubir;
  $('#b-csv').onclick = () => conBoton($('#b-csv'), async () => {
    const pAnt = pagina; pagina = 1;
    const r = await api('/api/facturas?' + params(500)); pagina = pAnt;
    descargarCsv(`facturas_${new Date().toISOString().slice(0, 10)}.csv`, [
      ['ID', 'Estado', 'CUIT', 'Proveedor', 'Tipo', 'Comprobante', 'Emisión', 'Vencimiento', 'Moneda', 'Total', 'Motivos', 'Recibida', 'Ref. Shares'],
      ...r.facturas.map(f => [f.id, ESTADOS[f.estado] || f.estado, f.cuit_emisor, f.razon_social_emisor, TIPOS[f.tipo_cbte_arca] || f.tipo_cbte_arca, nroCbte(f), f.fecha_emision, f.fecha_vto, f.moneda, String(f.total ?? '').replace('.', ','), f.excepciones, f.recibido_at, f.shares_ref]),
    ]);
    if (r.total > 500) toast('Se exportaron las primeras 500. Filtrá por fechas para el resto.');
  });
  await cargar();
}

// ---------------------------------------------------------------------------
//  Detalle de una factura (PDF a la izquierda, datos editables a la derecha)
// ---------------------------------------------------------------------------
async function vistaFactura(el, id) {
  await cuentas().catch(() => null);
  const r = await api('/api/facturas/' + id);
  if (!r || !r.factura) throw new Error(`No existe la factura #${id}.`);
  pintarFactura(el, r);
  cargarPdf(id);
}

// ---------------------------------------------------------------------------
//  Visor de PDF propio (pdf.js): páginas a lo ancho, sin la barra lateral del navegador,
//  con zoom, abrir en pestaña nueva y descargar. Si pdf.js no carga, usa el visor del navegador.
// ---------------------------------------------------------------------------
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let _pdfjsCarga = null;
function cargarPdfjs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!_pdfjsCarga) _pdfjsCarga = new Promise((ok, mal) => {
    const sc = document.createElement('script');
    sc.src = PDFJS + 'pdf.min.js'; sc.integrity = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e'; sc.crossOrigin = 'anonymous';
    sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
    sc.onerror = () => { _pdfjsCarga = null; mal(new Error('no cargó pdf.js')); };
    document.head.appendChild(sc);
  });
  return _pdfjsCarga;
}

async function cargarPdf(id, intento = 1, ruta = null) {
  if (!$('#visor')) return;
  try {
    let res;
    try { res = await api(ruta || `/api/facturas/${id}/pdf`, { raw: true }); }
    catch (e) {
      if (intento < 2) { await new Promise(r => setTimeout(r, 2000)); return cargarPdf(id, intento + 1, ruta); }   // reintento automático
      throw e;
    }
    const blob = await res.blob();
    if (S.pdfUrl) URL.revokeObjectURL(S.pdfUrl);
    S.pdfUrl = URL.createObjectURL(blob);
    S.pdfBytes = new Uint8Array(await blob.arrayBuffer());
    await mostrarPdf();
  } catch (e) {
    const v = $('#visor');
    if (v) {
      v.innerHTML = `<div class="vacio"><span>No se pudo cargar el PDF. ${esc(/HTTP 5\d\d/.test(e.message) ? 'El servicio de archivos no respondió.' : e.message)}<br><button class="btn btn-chico" id="pdf-reint" style="margin-top:10px">${ICO.refresh}Reintentar</button></span></div>`;
      const br = $('#pdf-reint', v); if (br) br.onclick = () => { v.innerHTML = '<div class="vacio"><span><span class="cargando"></span> Cargando PDF</span></div>'; cargarPdf(id, 1, ruta); };
    }
  }
}

async function mostrarPdf() {
  const visor = $('#visor');
  if (!visor || !S.pdfUrl) return;
  S.pdfZoom = S.pdfZoom || 1;
  visor.innerHTML = `<div class="pdf-barra">
      <button class="ibtn" data-z="-" title="Alejar" aria-label="Alejar">${svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/>')}</button>
      <span class="pdf-zoom">${Math.round(S.pdfZoom * 100)}%</span>
      <button class="ibtn" data-z="+" title="Acercar" aria-label="Acercar">${svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>')}</button>
      <button class="ibtn" data-z="1" title="Ajustar al ancho" aria-label="Ajustar al ancho">${svgI('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>')}</button>
      <span style="flex:1"></span>
      <a class="ibtn" href="${S.pdfUrl}" target="_blank" rel="noopener" title="Abrir en pestaña nueva" aria-label="Abrir en pestaña nueva">${svgI('<path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>')}</a>
      <a class="ibtn" href="${S.pdfUrl}" download="factura.pdf" title="Descargar" aria-label="Descargar">${svgI('<path d="M12 3v12M8 11l4 4 4-4M4 21h16"/>')}</a>
    </div><div class="pdf-paginas" id="pdf-paginas"><div class="vacio"><span><span class="cargando"></span> Abriendo PDF…</span></div></div>`;
  $$('[data-z]', visor).forEach(b => b.onclick = () => {
    S.pdfZoom = b.dataset.z === '1' ? 1 : Math.min(3, Math.max(0.5, S.pdfZoom + (b.dataset.z === '+' ? 0.25 : -0.25)));
    mostrarPdf();
  });
  const cont = $('#pdf-paginas', visor);
  let pdfjs;
  try { pdfjs = await cargarPdfjs(); }
  catch { cont.innerHTML = `<iframe src="${S.pdfUrl}#view=FitH&navpanes=0" title="PDF de la factura"></iframe>`; cont.classList.add('con-iframe'); return; }
  try {
    const doc = await pdfjs.getDocument({ data: S.pdfBytes.slice(), isEvalSupported: false }).promise;
    if (!cont.isConnected) return;
    cont.innerHTML = '';
    const ancho = Math.max(280, cont.clientWidth - 24) * S.pdfZoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    for (let n = 1; n <= doc.numPages; n++) {
      const pag = await doc.getPage(n);
      const base = pag.getViewport({ scale: 1 });
      const vp = pag.getViewport({ scale: (ancho / base.width) * dpr });
      const cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
      cv.style.width = Math.floor(vp.width / dpr) + 'px';
      cv.title = 'Doble clic: abrir en pestaña nueva';
      cv.ondblclick = () => window.open(S.pdfUrl, '_blank', 'noopener');
      if (!cont.isConnected) return;
      cont.appendChild(cv);
      await pag.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }
    if (doc.numPages > 1) cont.insertAdjacentHTML('beforeend', `<div class="pdf-pie">${doc.numPages} páginas</div>`);
  } catch (e) {
    cont.innerHTML = `<iframe src="${S.pdfUrl}#view=FitH&navpanes=0" title="PDF de la factura"></iframe>`; cont.classList.add('con-iframe');
  }
}

function posCola(id) {
  const cola = leerCola(), i = cola.indexOf(Number(id));
  return { i, n: cola.length, ant: i > 0 ? cola[i - 1] : null, sig: i >= 0 && i < cola.length - 1 ? cola[i + 1] : null };
}
const ORIGEN_CUENTA = { regla: 'Regla de imputación', shares: 'La que usa en Shares', proveedor: 'Cuenta habitual del proveedor', ia: 'Sugerida por Gemini', manual: 'Elegida por una persona' };

function bloqueCuenta(r, d, editable) {
  const cod = d.imputacion?.codigo_concepto;
  return `<div class="sugerida"><span class="ico">${ICO.sparkle}</span><div style="min-width:0"><div class="cod">${esc(cod || 'Sin cuenta')}</div><div class="small">${esc(r.cuenta?.denominacion || nombreCuenta(cod) || 'Elegí una cuenta del plan')}</div></div>
    <div class="src">${esc(ORIGEN_CUENTA[d.imputacion?.origen] || 'Sin definir')}${d.imputacion?.detalle ? `<br><b>${esc(d.imputacion.detalle)}</b>` : ''}</div></div>
    ${editable ? `<button type="button" class="btn btn-ghost btn-chico" id="b-otra-cuenta" style="align-self:flex-start">Elegir otra cuenta</button>` : ''}`;
}

// Estado de pago leído de Shares (solo lectura: los pagos se hacen en Shares)
const EST_PAGO_SH = { pagada: ['Pagada en Shares', 'b-cargada'], parcial: ['Pagada en parte', 'b-warn'], pendiente: ['Impaga en Shares', 'b-aviso'], sin_confirmar: ['Sin aprobar en Shares', 'b-aviso'], error: ['No se pudo consultar', 'b-critica'], sin_datos: ['Sin datos para consultar', 'b-aviso'] };
function bloquePagoShares(ps) {
  if (!ps) return `<div class="pago-sh"><p class="small muted">Aún no se consultó el estado de pago en Shares. La consulta se realiza automáticamente varias veces por día.</p>${puede('aprobador') ? `<button class="btn btn-chico" id="b-pago-sh">${ICO.refresh}Consultar ahora</button>` : ''}</div>`;
  const e = EST_PAGO_SH[ps.estado] || [ps.estado, 'b-aviso'];
  const imp = safeJsonF(ps.imputaciones_json) || {};
  const filas = [
    ...(imp.ordenes_pago || []).map(o => ({ f: o.fecha, t: `Orden de pago ${o.nro_orden || o.numero || ''}`, a: o.importe_aplicado, det: (o.medios_pago || []).map(mp => `${mp.descripcion}${mp.detalle ? ' (' + mp.detalle + ')' : ''}${mp.nro_cheque ? ' cheque ' + mp.nro_cheque : ''}: ${$$m(mp.importe)}`).join(' · ') })),
    ...(imp.notas_credito || []).map(n => ({ f: n.fecha, t: `Nota de crédito ${n.numero || ''}`, a: n.importe_aplicado, det: n.observaciones || '' })),
    ...(imp.ajustes || []).map(a => ({ f: a.fecha, t: `Ajuste ${a.numero || ''}`, a: a.importe_aplicado, det: a.observaciones || '' })),
  ];
  return `<div class="pago-sh">
    <div class="pago-sh-top"><span class="badge ${e[1]}">${esc(e[0])}</span>
      ${ps.importe_pendiente != null && ps.estado !== 'pagada' ? `<span>Falta pagar <b>${$$m(ps.importe_pendiente)}</b>${ps.importe_total ? ` de ${$$m(ps.importe_total)}` : ''}</span>` : ''}
      ${ps.estado === 'sin_confirmar' ? '<span class="small muted">Pendiente de aprobación en "Agente IA" de Shares. Una vez aprobada, se informará su estado de pago.</span>' : ''}
      ${ps.error ? `<span class="small txt-neg">${esc(ps.error)}</span>` : ''}
      <span class="small muted" style="margin-left:auto">consultado ${fmtFH(ps.consultado_at)}</span>
      ${puede('aprobador') && ps.estado !== 'pagada' ? `<button class="btn btn-chico" id="b-pago-sh">${ICO.refresh}Consultar ahora</button>` : ''}</div>
    ${filas.length ? `<table class="pago-sh-t"><tbody>${filas.map(x => `<tr><td class="mono">${esc(x.f || '')}</td><td><b>${esc(x.t)}</b>${x.det ? `<small class="sub-celda">${esc(x.det)}</small>` : ''}</td><td class="num">${$$m(x.a)}</td></tr>`).join('')}</tbody></table>` : ''}
  </div>`;
}
function safeJsonF(t) { try { return t ? JSON.parse(t) : null; } catch { return null; } }

function pintarFactura(el, r) {
  const f = r.factura, d = r.datos || vacioDatos(), c = d.comprobante || {}, im = d.importes || {};
  const editable = !esDirector() && ['recibida', 'excepcion', 'lista', 'error_shares'].includes(f.estado);
  const abiertas = r.excepciones.filter(e => !e.resuelta && e.severidad !== 'aviso');
  const dis = editable ? '' : 'disabled';
  const inp = (name, val, extra = '') => `<input name="${name}" value="${esc(val ?? '')}" ${dis} ${extra}>`;
  const pc = posCola(f.id);
  const nombre = d.emisor?.razon_social || f.razon_social_emisor || f.archivo_nombre || 'Factura';
  const tot = im.total || f.total;
  const mon = (c.moneda || f.moneda) && (c.moneda || f.moneda) !== 'PES' ? (c.moneda || f.moneda) + ' ' : '';
  const hay = (cod) => abiertas.some(e => e.codigo === cod);
  const yAseguir = pc.sig && f.estado === 'excepcion' ? ' y seguir' : '';

  // ---- Qué falta (tarea) ----
  let tarea = '';
  if (['recibida', 'leyendo'].includes(f.estado) && !r.datos) {
    tarea = `<section class="tarea"><div class="panel-titulo"><h2>Se está leyendo</h2><span class="badge b-recibida">En cola</span></div><div class="cuerpo"><p>El lector (QR + configuración del proveedor) la procesa en su próximo ciclo, en 1–2 minutos.${f.error_proceso ? ' Último error: ' + esc(f.error_proceso) : ''}</p></div></section>`;
  } else if (f.estado === 'no_factura') {
    tarea = `<section class="tarea"><div class="panel-titulo"><h2>No parece una factura</h2><span class="badge b-no_factura">No es factura</span></div><div class="cuerpo"><p>${esc(f.rechazo_motivo || 'No tiene CAE ni QR.')} El archivo se conserva. Si se trata de una factura, seleccioná “Es una factura” para procesarla nuevamente con IA.</p>
      <div class="acciones" style="margin-top:10px"><button class="btn btn-acento" id="b-esfac">${ICO.check}Es una factura: leerla</button><button class="btn" id="b-descnf">Descartar</button></div></div></section>`;
  } else if (f.estado === 'rechazada') {
    tarea = `<section class="tarea critica"><div class="panel-titulo"><h2>Rechazada</h2></div><div class="cuerpo"><p>${esc(f.rechazo_motivo || 'Sin motivo registrado.')}</p></div></section>`;
  } else if (['en_cola', 'enviando'].includes(f.estado)) {
    tarea = `<section class="tarea"><div class="panel-titulo"><h2>${f.estado === 'enviando' ? 'Enviándose a Shares' : 'En cola para Shares'}</h2><span class="badge b-${f.estado}">${esc(ESTADOS[f.estado])}</span></div><div class="cuerpo"><p>Se envía automáticamente en segundo plano, con todos los controles vigentes. Si Shares limita las solicitudes, el envío se reintenta. No requiere acción.</p></div></section>`;
  } else if (f.estado === 'error_shares' && r.shares_respuesta) {
    tarea = `<section class="tarea critica"><div class="panel-titulo"><h2>Shares no la aceptó</h2>${r.shares_respuesta.http_status ? `<span class="badge b-critica">HTTP ${esc(r.shares_respuesta.http_status)}</span>` : ''}</div><div class="cuerpo"><p>${esc(r.shares_respuesta.error || r.shares_respuesta.body?.message || JSON.stringify(r.shares_respuesta.body || {}).slice(0, 300))}</p></div></section>`;
  } else if (abiertas.length) {
    const critica = abiertas.some(e => e.severidad === 'critica');
    const verSug = !!r.datos;   // la cuenta se muestra siempre: es lo que más se mira antes de mandar a Shares
    tarea = `<section class="tarea ${critica ? 'critica' : ''}"><div class="panel-titulo"><h2>${abiertas.length === 1 ? 'Pendiente: ' + esc(motivo(abiertas[0].codigo).t.toLowerCase()) : `${abiertas.length} observaciones pendientes`}</h2><span class="badge ${critica ? 'b-critica' : 'b-acc'}">${critica ? 'Importante' : 'Para resolver'}</span></div>
      <div class="cuerpo">
        ${abiertas.map(e => { const m = motivo(e.codigo); return `<div class="excepcion ${e.severidad}" data-cod="${esc(e.codigo)}"><div class="txt"><div class="vivo-ok">${ICO.check}<span></span></div><div><b>${esc(m.t)}</b> <span class="cod muted">${esc(e.codigo)}</span></div><div class="small">${esc(String(e.mensaje || '').replace(/“Confirmar proveedor”/g, '“Confirmar”'))}</div>${m.d && m.d !== e.mensaje ? `<div class="small muted">${esc(m.d)}</div>` : ''}</div>
          ${editable && !['IMPUTACION', 'PROVEEDOR_NUEVO'].includes(e.codigo) && (e.severidad !== 'critica' || puede('admin')) ? `<button class="btn btn-chico" data-aceptar="${esc(e.codigo)}">Aceptar igual</button>` : ''}
          ${e.codigo === 'PROVEEDOR_DESCONOCIDO' && puede('aprobador') ? `<button class="btn btn-chico btn-negro" id="b-alta-prov">Dar de alta</button>` : ''}</div>`; }).join('')}
        ${verSug ? bloqueCuenta(r, d, editable) : ''}
      </div></section>`;
  } else if (f.estado === 'lista') {
    tarea = `<section class="tarea bien"><div class="panel-titulo"><h2>Todo en orden</h2><span class="badge b-ok">Lista para Shares</span></div><div class="cuerpo"><p>Superó todos los controles. Verificá la cuenta contable; ${puede('aprobador') ? 'luego podés enviarla desde aquí o junto con las demás desde “Enviar a Shares”.' : 'un aprobador la enviará a Shares.'}</p>
      ${r.datos ? bloqueCuenta(r, d, editable) : ''}</div></section>`;
  } else if (f.estado === 'cargada') {
    tarea = `<section class="tarea bien"><div class="panel-titulo"><h2>Cargada en Shares</h2>${f.shares_ref ? `<span class="badge b-ok">Ref. ${esc(f.shares_ref)}</span>` : ''}</div><div class="cuerpo"><p>La factura completó el circuito. La carga manual demandaba unos ${TIEMPOS.manual} minutos; con el sistema, ${f.auto_ok ? 'procesada automáticamente: ~' + TIEMPOS.auto : '~' + TIEMPOS.revisada} min. <b>Ahorro: ${String(TIEMPOS.manual - (f.auto_ok ? TIEMPOS.auto : TIEMPOS.revisada)).replace('.', ',')} min.</b></p>
      <h3 style="margin:14px 0 6px">Pago</h3>${bloquePagoShares(r.pago_shares)}</div></section>`;
  }

  // ---- Controles (checklist) ----
  const items = [];
  if (r.datos) items.push(['ok', ICO.check, 'Leída del PDF', METODOS[f.lector_metodo] || 'Datos cargados']);
  if (r.qr) items.push(['ok', ICO.check, 'Tiene QR de ARCA', 'CUIT, número, fecha y total para cruzar']);
  if (r.arca?.resultado === 'A') items.push(['ok', ICO.shield, 'ARCA aprobó el CAE', 'Constatado ' + fmtFH(r.arca.consultado_at)]);
  for (const e of r.excepciones) {
    const m = motivo(e.codigo);
    if (e.resuelta) items.push(['acep', ICO.check, m.t + ' · aceptada', `${e.resuelta_por}: “${e.resolucion}”`]);
    else if (e.severidad === 'aviso') items.push(['aviso', ICO.info, m.t, e.mensaje]);
    else if (e.severidad === 'critica') items.push(['mal', ICO.x, m.t, e.mensaje]);
    else items.push(['falta', ICO[m.ico] || ICO.info, m.t, e.mensaje]);
  }
  const nOk = items.filter(x => x[0] === 'ok' || x[0] === 'acep').length;

  // ---- Botones: solo tres. Confirmar (guarda lo corregido + confirma), Volver a leer, Rechazar ----
  const bots = [];
  if (editable) bots.push(['b-ok', `${ICO.check}Confirmar${yAseguir}`, 1]);
  if (f.estado === 'lista' && puede('aprobador')) bots.push(['b-enviar', `${ICO.send}Enviar a Shares`, 2, 'btn-negro']);
  if (f.estado === 'error_shares' && puede('aprobador')) bots.push(['b-enviar', `${ICO.send}Reintentar envío`, 2, 'btn-negro']);
  if (editable) bots.push(['b-ia', `${ICO.refresh}Volver a leer`, 9]);
  if (editable) bots.push(['b-rechazar', 'Rechazar', 10, 'btn-rojo']);
  if (f.estado === 'rechazada' && puede('aprobador')) bots.push(['b-reabrir', `${ICO.refresh}Reabrir`, 1]);
  bots.sort((a, b) => a[2] - b[2]);

  el.innerHTML = `
  <div class="encabezado" style="margin-bottom:16px">
    <div class="navfact"><a class="btn btn-ghost btn-chico" href="#/bandeja">${ICO.back}Para revisar</a><span class="tag mono">#${f.id}</span>${pc.i >= 0 ? `<span class="tag">${pc.i + 1} de ${pc.n}</span>` : ''}</div>
    ${pc.i >= 0 ? `<div class="acciones"><button class="btn btn-chico" id="b-ant" ${pc.ant ? '' : 'disabled'}>${ICO.back}Anterior</button><button class="btn btn-chico" id="b-sig" ${pc.sig ? '' : 'disabled'}>Siguiente ${ICO.arrow}</button></div>` : ''}
  </div>
  <div class="detalle">
    <div class="visor" id="visor" aria-label="PDF de la factura"><div class="vacio"><span><span class="cargando"></span> Cargando PDF…</span></div></div>
    <div class="lado" id="lado">
      <section class="panel ficha">
        <div class="fila1">${badgeEstado(f.estado)}${f.lector_metodo ? `<span class="tag">${ICO.sparkle}${esc(METODOS[f.lector_metodo] || f.lector_metodo)}</span>` : ''}</div>
        <h2>${esc(nombre)}</h2>
        <div class="meta"><span class="mono">${fmtCuit(d.emisor?.cuit || f.cuit_emisor)}</span><span>${esc(TIPOS[c.tipo_arca] || 'Comprobante')} ${c.pto_vta != null ? nroCbte({ pto_vta: c.pto_vta, numero: c.numero }) : ''}</span>${c.fecha_emision ? `<span>Emitida ${fmtF(c.fecha_emision)}</span>` : ''}
          <span>${esc(f.origen === 'mail' ? 'Por mail de ' + (f.mail_from || '?').replace(/<.*>/, '').replace(/"/g, '').trim() : f.mail_from || 'Carga manual')} · ${fmtFH(f.recibido_at)}</span>${f.shares_ref ? `<span>Ref. Shares <b class="mono">${esc(f.shares_ref)}</b></span>` : ''}</div>
        <div class="total"><b>${tot != null && tot !== '' ? esc(mon) + $$m(tot) : '—'}</b>${c.fecha_vto_pago ? `<span class="tag">${ICO.clock}Vence ${fmtF(c.fecha_vto_pago)}</span>` : ''}</div>
      </section>
      ${tarea}
      ${items.length ? `<section class="panel"><div class="panel-titulo"><h2>Controles</h2><span class="ayuda">${nOk} de ${items.length} bien</span></div>
        <ul class="controles">${items.map(([k, ic, t, dsc]) => `<li class="${k}"><span class="ck ${k}">${ic}</span><div><div class="t">${esc(t)}</div><div class="d">${esc(dsc || '')}</div></div></li>`).join('')}</ul></section>` : ''}
      <section class="panel">
      <div class="tabs" id="tabs"><button class="activo" data-tab="datos">Datos</button><button data-tab="shares">Cómo va a Shares</button><button data-tab="arca">Lectura y ARCA</button><button data-tab="hist">Historial</button></div>
      <form id="f-datos" class="tab" data-tab="datos" autocomplete="off">
        <div class="seccion"><h3>Comprobante</h3>
          <div class="fila">
            <div class="campo"><label>Tipo ARCA</label><select name="comprobante.tipo_arca" ${dis}><option value="">—</option>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${String(c.tipo_arca) === k ? 'selected' : ''}>${k} · ${v}</option>`).join('')}</select></div>
            <div class="campo"><label>Punto de venta</label>${inp('comprobante.pto_vta', c.pto_vta, 'inputmode="numeric" class="mono"')}</div>
            <div class="campo"><label>Número</label>${inp('comprobante.numero', c.numero, 'inputmode="numeric" class="mono"')}</div>
          </div>
          <div class="fila">
            <div class="campo"><label>Fecha emisión</label><input type="date" name="comprobante.fecha_emision" value="${esc(c.fecha_emision || '')}" ${dis}></div>
            <div class="campo"><label>Vto. de pago</label><input type="date" name="comprobante.fecha_vto_pago" value="${esc(c.fecha_vto_pago || '')}" ${dis}></div>
            <div class="campo"><label>Moneda</label><select name="comprobante.moneda" ${dis}>${['PES', 'DOL', 'EUR'].map(m => `<option ${c.moneda === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
          </div>
          <div class="fila">
            <div class="campo"><label>Autorización</label><select name="comprobante.tipo_autorizacion" ${dis}>${['CAE', 'CAEA', 'CAI'].map(m => `<option ${c.tipo_autorizacion === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
            <div class="campo" style="grid-column: span 2"><label>CAE</label>${inp('comprobante.cae', c.cae, 'class="mono" inputmode="numeric"')}</div>
          </div>
        </div>
        <div class="seccion"><h3>Partes</h3>
          <div class="fila">
            <div class="campo"><label>CUIT emisor</label>${inp('emisor.cuit', d.emisor?.cuit, 'class="mono" inputmode="numeric"')}</div>
            <div class="campo" style="grid-column: span 2"><label>Razón social emisor</label>${inp('emisor.razon_social', d.emisor?.razon_social)}</div>
          </div>
          <div class="fila">
            <div class="campo"><label>CUIT receptor</label>${inp('receptor.cuit', d.receptor?.cuit, 'class="mono" inputmode="numeric"')}</div>
            <div class="campo" style="grid-column: span 2"><label>Razón social receptor</label>${inp('receptor.razon_social', d.receptor?.razon_social)}</div>
          </div>
          <div class="fila">
            <div class="campo"><label>CBU en la factura</label>${inp('pago.cbu', d.pago?.cbu, 'class="mono"')}</div>
            <div class="campo"><label>Alias</label>${inp('pago.alias', d.pago?.alias)}</div>
          </div>
          ${r.proveedor ? `<p class="ayuda">Maestro: ${esc(r.proveedor.razon_social)} · cond. IVA ${esc(r.proveedor.condicion_iva ?? '—')} · CBU ${esc(r.proveedor.cbu || '—')} · cuenta ${esc(r.proveedor.cuenta_default || '—')}</p>` : ''}
        </div>
        <div class="seccion"><h3>Importes</h3>
          <div class="grid-items small muted"><span>Alícuota</span><span>Neto gravado</span><span>IVA</span><span></span></div>
          <div id="gravado">${(im.gravado || []).map(filaGravado).join('')}</div>
          ${editable ? '<button type="button" class="btn btn-ghost btn-chico" id="add-grav">+ Alícuota</button>' : ''}
          <div class="fila" style="margin-top:12px">
            <div class="campo"><label>Sin IVA discriminado (B/C)</label>${inp('importes.sin_discriminar', im.sin_discriminar || '', 'class="num"')}</div>
            <div class="campo"><label>No gravado</label>${inp('importes.no_gravado', im.no_gravado || '', 'class="num"')}</div>
            <div class="campo"><label>Exento</label>${inp('importes.exento', im.exento || '', 'class="num"')}</div>
            <div class="campo"><label>Otros tributos</label>${inp('importes.otros_tributos', im.otros_tributos || '', 'class="num"')}</div>
          </div>
          <h3 style="margin:8px 0">Percepciones</h3>
          <div class="grid-perc small muted"><span>Tipo</span><span>Jurisdicción</span><span>Importe</span><span></span></div>
          <div id="percepciones">${(d.percepciones || []).map(filaPercepcion).join('')}</div>
          ${editable ? '<button type="button" class="btn btn-ghost btn-chico" id="add-perc">+ Percepción</button>' : ''}
          <div class="fila" style="margin-top:12px"><div class="campo"><label>TOTAL del comprobante</label>${inp('importes.total', im.total || '', 'class="num" style="font-weight:700"')}</div></div>
          <div id="cuadre"></div>
        </div>
        <div class="seccion" id="sec-imputacion"><h3>Imputación</h3>
          ${datalistCuentas()}
          <div class="fila">
            <div class="campo"><label>Cuenta (codigo_concepto)</label><input name="imputacion.codigo_concepto" list="dl-cuentas" class="mono" value="${esc(d.imputacion?.codigo_concepto || '')}" ${dis}></div>
            <div class="campo" style="grid-column: span 2"><label>Denominación</label><input id="den-cuenta" disabled value="${esc(r.cuenta?.denominacion || nombreCuenta(d.imputacion?.codigo_concepto))}"></div>
          </div>
          <p class="ayuda">Origen: <b>${esc({ regla: 'regla de imputación', shares: 'la que usa en Shares', proveedor: 'cuenta por defecto del proveedor', ia: 'sugerida por Gemini — confirmala', manual: 'elegida por una persona' }[d.imputacion?.origen] || 'sin definir')}</b>${d.imputacion?.detalle ? ' · ' + esc(d.imputacion.detalle) : ''}${d.ia?.motivo_cuenta && d.imputacion?.origen === 'ia' ? ' · ' + esc(d.ia.motivo_cuenta) : ''}</p>
          <div class="campo" style="margin-top:10px"><label for="obs-sh">Observaciones para Shares <span class="muted small">(opcional, máx. 150 caracteres)</span></label>
            <textarea id="obs-sh" name="envio.observaciones" maxlength="150" rows="2" placeholder="Se agregan al comienzo de las observaciones del comprobante en Shares" ${dis}>${esc(d.envio?.observaciones || '')}</textarea></div>
          ${d.local_detectado || d.detalle_resumen ? `<p class="small">${d.detalle_resumen ? `<b>Detalle:</b> ${esc(d.detalle_resumen)} ` : ''}${d.local_detectado ? `<b>Local:</b> ${esc(d.local_detectado)}` : ''}</p>` : ''}
          ${editable ? `<label class="check"><input type="checkbox" id="chk-regla"> Guardar como regla para este proveedor</label>
          <div class="campo hidden" id="c-palabra"><label>…solo cuando el detalle/local contenga (opcional)</label><input id="palabra" placeholder="ej. UNICENTER — vacío = siempre"></div>` : ''}
        </div>
      </form>
      <div class="tab hidden" data-tab="shares"><div class="seccion">
        ${r.shares_enviado ? `<h3>Enviado a Shares</h3><pre class="json">${esc(JSON.stringify(r.shares_enviado, null, 2))}</pre><h3 style="margin-top:12px">Respuesta</h3><pre class="json">${esc(JSON.stringify(r.shares_respuesta, null, 2))}</pre>`
        : r.shares_preview ? `<h3>Así se va a enviar</h3>${r.shares_preview.problemas.length ? `<div class="excepcion normal"><div class="txt">${r.shares_preview.problemas.map(esc).join('<br>')}</div></div>` : ''}<pre class="json">${esc(JSON.stringify(r.shares_preview.payload, null, 2))}</pre>` : '<p class="muted">Sin datos.</p>'}
      </div></div>
      <div class="tab hidden" data-tab="arca"><div class="seccion">
        <h3>Constatación ARCA (WSCDC)</h3>${r.arca ? `<dl class="kv"><dt>Resultado</dt><dd>${esc(r.arca.resultado)} ${r.arca.resultado === 'A' ? '(aprobado)' : r.arca.resultado === 'R' ? '(rechazado)' : ''}</dd><dt>Consultado</dt><dd>${fmtFH(r.arca.consultado_at)}</dd><dt>Ambiente</dt><dd>${esc(r.arca.modo || '')}</dd><dt>Observaciones</dt><dd>${esc((r.arca.observaciones || []).join(' | ') || '—')}</dd></dl>` : `<p class="muted">${S.arca === 'off' ? 'ARCA está desactivado (falta configurar el certificado).' : 'Sin consulta todavía.'}</p>`}
        <h3 style="margin-top:16px">QR de ARCA embebido en el PDF</h3>${r.qr ? `<pre class="json">${esc(JSON.stringify(r.qr, null, 2))}</pre>` : '<p class="muted">No se encontró el link del QR dentro del PDF (puede estar solo como imagen).</p>'}
        <h3 style="margin-top:16px">Cómo se leyó</h3><dl class="kv"><dt>Método</dt><dd>${esc(METODOS[f.lector_metodo] || '—')}</dd><dt>QR ARCA</dt><dd>${esc(r.lector?.qr ? 'leído (' + r.lector.qr + ')' : 'no encontrado')}</dd>
          <dt>Configuración</dt><dd>${r.plantilla ? 'v' + esc(r.plantilla.version) + ' activa · ' + esc(r.plantilla.usos) + ' usos · aprobada por ' + esc(persona(r.plantilla.aprobada_por) || '—') : 'sin configuración activa'}</dd>
          ${r.lector?.modelo ? `<dt>Modelo IA</dt><dd>${esc(r.lector.modelo)}</dd>` : ''}${d.ia?.observaciones ? `<dt>Observaciones IA</dt><dd>${esc(d.ia.observaciones)}</dd>` : ''}
          ${(r.lector?.problemas_previos || []).length ? `<dt>Problemas resueltos</dt><dd>${esc(r.lector.problemas_previos.join(' '))}</dd>` : ''}</dl>
        ${r.lector?.texto ? `<details style="margin-top:12px"><summary class="small">Ver el texto que leyó del PDF</summary><pre class="json">${esc(r.lector.texto)}</pre></details>` : ''}
      </div></div>
      <div class="tab hidden" data-tab="hist"><div class="tabla-wrap"><table><thead><tr><th>Cuándo</th><th>Quién</th><th>Acción</th><th>Campo</th><th>Antes → Después</th></tr></thead><tbody>
        ${r.auditoria.map(a => `<tr><td class="small mono">${fmtFH(a.ts)}</td><td class="small">${esc(persona(a.usuario))}</td><td class="small">${esc(a.accion)}</td><td class="small mono">${esc(a.campo || '')}</td><td class="small mono">${esc(a.valor_anterior ?? '')} → ${esc(a.valor_nuevo ?? '')}</td></tr>`).join('') || '<tr><td colspan="5" class="vacio">Sin movimientos.</td></tr>'}
      </tbody></table></div></div>
      </section>
      ${bots.length ? `<div class="barra-acciones">${bots.map(([id, html, , cls], i) => `<button class="btn ${i === 0 && !cls ? 'btn-acento principal' : cls || ''}" id="${id}">${html}</button>`).join('')}</div>` : ''}
    </div>
  </div>`;
  conectarFactura(el, r);
}

function vacioDatos() {
  return { emisor: {}, receptor: {}, comprobante: { moneda: 'PES', tipo_autorizacion: 'CAE' }, importes: { gravado: [] }, percepciones: [], pago: {}, imputacion: {} };
}
function filaGravado(g = {}) {
  return `<div class="grid-items" data-grav>
    <select data-k="alicuota">${[21, 10.5, 27, 5, 2.5].map(a => `<option value="${a}" ${Number(g.alicuota) === a ? 'selected' : ''}>${String(a).replace('.', ',')}%</option>`).join('')}</select>
    <input data-k="neto" class="num" value="${esc(g.neto ?? '')}"><input data-k="iva" class="num" value="${esc(g.iva ?? '')}">
    <button type="button" class="btn btn-chico" data-quitar title="Quitar">×</button></div>`;
}
function filaPercepcion(p = {}) {
  return `<div class="grid-perc" data-perc>
    <select data-k="tipo">${['IVA', 'IIBB', 'GANANCIAS', 'MUNICIPAL', 'OTRO'].map(t => `<option ${p.tipo === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select data-k="jurisdiccion"><option value="">—</option>${JURIS.map(j => `<option ${p.jurisdiccion === j ? 'selected' : ''}>${j}</option>`).join('')}</select>
    <input data-k="importe" class="num" value="${esc(p.importe ?? '')}">
    <button type="button" class="btn btn-chico" data-quitar title="Quitar">×</button></div>`;
}
const numAR = (v) => { let s = String(v ?? '').trim().replace(/[$\s]/g, ''); if (!s) return 0; if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, ''); return Number(s) || 0; };

function leerFormulario(base) {
  const f = $('#f-datos');
  const d = JSON.parse(JSON.stringify(base || vacioDatos()));
  for (const el of $$('[name]', f)) {
    const [a, b] = el.name.split('.');
    d[a] = d[a] || {};
    d[a][b] = el.value === '' ? null : el.value;
  }
  d.importes.gravado = $$('[data-grav]', f).map(row => ({ alicuota: Number($('[data-k=alicuota]', row).value), neto: numAR($('[data-k=neto]', row).value), iva: numAR($('[data-k=iva]', row).value) }));
  for (const k of ['sin_discriminar', 'no_gravado', 'exento', 'otros_tributos', 'total']) d.importes[k] = numAR(d.importes[k]);
  d.percepciones = $$('[data-perc]', f).map(row => ({ tipo: $('[data-k=tipo]', row).value, jurisdiccion: $('[data-k=jurisdiccion]', row).value || null, importe: numAR($('[data-k=importe]', row).value) }));
  return d;
}

function actualizarCuadre() {
  const box = $('#cuadre');
  if (!box) return;
  const d = leerFormulario();
  let s = 0;
  for (const g of d.importes.gravado) s += g.neto + g.iva;
  s += d.importes.sin_discriminar + d.importes.no_gravado + d.importes.exento + d.importes.otros_tributos;
  for (const p of d.percepciones) s += p.importe;
  s = Math.round(s * 100) / 100;
  const dif = Math.round((s - d.importes.total) * 100) / 100;
  box.innerHTML = `<div class="cuadre ${Math.abs(dif) <= 0.05 ? 'ok' : 'mal'}"><span>Suma de componentes ${$$m(s)}</span><span>${Math.abs(dif) <= 0.05 ? 'Cierra ✓' : 'Diferencia ' + $$m(dif)}</span></div>`;
}

function conectarFactura(el, r) {
  const id = r.factura.id;
  const bps = $('#b-pago-sh', el);
  if (bps) bps.onclick = () => conBoton(bps, async () => {
    const x = await api(`/api/facturas/${id}/pago-shares`, { method: 'POST' });
    toast(x.pago_shares ? `Shares: ${(EST_PAGO_SH[x.pago_shares.estado] || [x.pago_shares.estado])[0]}` : 'Consultado');
    const n = await api('/api/facturas/' + id); pintarFactura(el, n); conectarFactura(el, n);
  });
  const pc = posCola(id);
  const recargar = (nuevo) => {
    S.cnt = null;
    // Si estaba para revisar y quedó resuelta, pasa sola a la siguiente de la cola
    if (r.factura.estado === 'excepcion' && nuevo.factura.estado !== 'excepcion' && pc.sig) { location.hash = '#/factura/' + pc.sig; return; }
    pintarFactura(el, nuevo); if (S.pdfUrl) mostrarPdf(); else cargarPdf(id);
  };
  const bAnt = $('#b-ant'), bSig = $('#b-sig');
  if (bAnt) bAnt.onclick = () => { if (pc.ant) location.hash = '#/factura/' + pc.ant; };
  if (bSig) bSig.onclick = () => { if (pc.sig) location.hash = '#/factura/' + pc.sig; };
  const bOtra = $('#b-otra-cuenta');
  if (bOtra) bOtra.onclick = () => { $('#tabs button[data-tab=datos]').click(); $('#sec-imputacion').scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => $('[name="imputacion.codigo_concepto"]').focus(), 300); };
  // Tabs
  $$('#tabs button', el).forEach(b => b.onclick = () => {
    $$('#tabs button', el).forEach(x => x.classList.toggle('activo', x === b));
    $$('.tab', el).forEach(t => t.classList.toggle('hidden', t.dataset.tab !== b.dataset.tab));
  });
  // Filas dinámicas
  const form = $('#f-datos');
  form.addEventListener('click', (e) => { if (e.target.matches('[data-quitar]')) { e.target.parentElement.remove(); actualizarCuadre(); } });
  form.addEventListener('input', (e) => {
    actualizarCuadre();
    setTimeout(controlEnVivo, 0);
    if (e.target.name === 'imputacion.codigo_concepto') $('#den-cuenta').value = nombreCuenta(e.target.value);
    // IVA automático al tipear el neto
    if (e.target.dataset.k === 'neto') {
      const row = e.target.closest('[data-grav]');
      const iva = $('[data-k=iva]', row);
      if (!iva.dataset.tocado) iva.value = (numAR(e.target.value) * Number($('[data-k=alicuota]', row).value) / 100).toFixed(2);
    }
    if (e.target.dataset.k === 'iva') e.target.dataset.tocado = '1';
  });
  const ag = $('#add-grav'), ap = $('#add-perc');
  if (ag) ag.onclick = () => $('#gravado').insertAdjacentHTML('beforeend', filaGravado({ alicuota: 21 }));
  if (ap) ap.onclick = () => { $('#percepciones').insertAdjacentHTML('beforeend', filaPercepcion({ tipo: 'IIBB' })); controlEnVivo(); };
  form.addEventListener('change', () => controlEnVivo());
  form.addEventListener('click', (e) => { if (e.target.closest('[data-quitar]')) setTimeout(controlEnVivo, 0); });

  // Mientras se corrige, cada cartel muestra si lo que se cambió ya lo resuelve (se confirma de verdad al tocar Confirmar)
  function controlEnVivo() {
    const box = $('.tarea'); if (!box) return;
    const d = leerFormulario(r.datos), o = r.datos || vacioDatos(), im = d.importes;
    let suma = 0; for (const g of im.gravado) suma += g.neto + g.iva;
    suma += im.sin_discriminar + im.no_gravado + im.exento + im.otros_tributos; for (const p of d.percepciones) suma += p.importe;
    const cierra = im.total > 0 && Math.abs(Math.round((suma - im.total) * 100) / 100) <= 0.05;
    const cambio = (a, b) => String(a ?? '') !== String(b ?? '');
    const oc = o.comprobante || {}, dc = d.comprobante || {};
    const tocoArca = cambio(numAR(o.importes?.total), im.total) || ['pto_vta', 'numero', 'fecha_emision', 'cae', 'tipo_arca'].some(k => cambio(oc[k], dc[k])) || cambio(o.emisor?.cuit, d.emisor?.cuit) || cambio(o.receptor?.cuit, d.receptor?.cuit);
    const cuenta = d.imputacion?.codigo_concepto;
    const cuentaOk = !!cuenta && (!S.cuentas?.length || S.cuentas.some(c => String(c.codigo_concepto) === String(cuenta)));
    const iibbOk = d.percepciones.filter(p => p.tipo === 'IIBB').every(p => p.jurisdiccion);
    const reglas = {
      ARITMETICA: cierra && 'Ahora los importes cierran.',
      LECTURA: cierra && dc.numero && dc.cae && d.emisor?.cuit && 'Datos completos y los importes cierran.',
      QR_INCONSISTENTE: cierra && tocoArca && 'Los datos fueron modificados: se volverán a controlar al confirmar.',
      ARCA_RECHAZADO: tocoArca && '!Los datos cambiaron: ARCA se volverá a consultar al confirmar.',
      ARCA_ERROR: tocoArca && '!Los datos cambiaron: ARCA se volverá a consultar al confirmar.',
      PROVEEDOR_NUEVO: '!Se resuelve al confirmar, si el desglose y la cuenta son correctos.',
      FORMATO_CAMBIO: '!Se resuelve al confirmar, si los datos son correctos.',
      FISCAL_MAPEO: iibbOk && 'Todas las percepciones de IIBB tienen jurisdicción.',
      IMPUTACION: cuentaOk && 'Cuenta elegida.',
      CUENTA_INEXISTENTE: cuentaOk && 'La cuenta existe en el plan.',
    };
    let listas = 0, total = 0;
    $$('.excepcion[data-cod]', box).forEach(card => {
      total++;
      const ok = reglas[card.dataset.cod];
      card.classList.toggle('vivo', !!ok);
      if (ok) { listas++; $('.vivo-ok span', card).textContent = ok.startsWith('!') ? ok.slice(1) : 'Corregido: ' + ok; }
    });
    if (!total) return;   // sin pendientes (ej. ya cargada): no se toca el título
    const h = $('.panel-titulo h2', box);
    if (h && !h.dataset.orig) h.dataset.orig = h.textContent;
    if (h) h.textContent = listas === total ? 'Controles completos: confirmá la factura' : listas ? `${h.dataset.orig} · ${listas} de ${total} en orden` : h.dataset.orig;
    box.classList.toggle('lista-vivo', listas === total);
  }
  controlEnVivo();
  const chk = $('#chk-regla');
  if (chk) chk.onchange = () => $('#c-palabra').classList.toggle('hidden', !chk.checked);
  actualizarCuadre();

  const guardar = (extra = {}) => api('/api/facturas/' + id, {
    method: 'PUT',
    body: { datos: leerFormulario(r.datos), guardar_regla: chk?.checked ? { palabra_clave: $('#palabra').value.trim() || null } : null, ...extra },
  });
  // Confirmar: guarda lo que se haya corregido y confirma lo que haga falta (proveedor nuevo / formato / cuenta)
  const bok = $('#b-ok');
  if (bok) bok.onclick = () => conBoton(bok, async () => {
    const abiertas = r.excepciones.filter(e => !e.resuelta && e.severidad !== 'aviso').map(e => e.codigo);
    let n;
    if (abiertas.includes('PROVEEDOR_NUEVO') || abiertas.includes('FORMATO_CAMBIO')) {
      try { n = await guardar({ confirmar_proveedor: true }); }
      catch (e) { if (!/lectura automática/i.test(e.message)) throw e; n = await guardar({ confirmar_imputacion: true }); }
    } else n = await guardar({ confirmar_imputacion: true });
    const quedan = (n.excepciones || []).filter(e => !e.resuelta && e.severidad !== 'aviso');
    if (n.factura.estado === 'lista') toast('Confirmada: pasó a "Enviar a Shares"');
    else if (quedan.length) toast(`Guardada. Todavía falta: ${quedan.map(e => motivo(e.codigo).t.toLowerCase()).join(', ')}`, true);
    else toast('Confirmada');
    recargar(n);
  });
  const bg = $('#b-guardar');
  if (bg) bg.onclick = () => conBoton(bg, async () => { const n = await guardar(); toast(n.factura.estado === 'lista' ? 'Guardada: lista para Shares' : 'Guardada y revalidada'); recargar(n); });
  const bc = $('#b-confirmar');
  if (bc) bc.onclick = () => conBoton(bc, async () => { const n = await guardar({ confirmar_imputacion: true }); toast('Cuenta confirmada'); recargar(n); });
  const bia = $('#b-ia');
  if (bia) bia.onclick = () => modal(`<h2>Volver a leer el PDF</h2><p class="muted">Se descartan los datos editados y la factura vuelve a la cola del lector.</p>
      <label class="check"><input type="radio" name="modo" value="0" checked> Con la configuración del proveedor (o reglas generales si no tiene)</label>
      ${puede('aprobador') ? '<label class="check"><input type="radio" name="modo" value="1"> Forzar lectura con Gemini (IA)</label>' : ''}
      <div class="acciones" style="margin-top:12px"><button class="btn btn-negro" id="b-rel">Volver a leer</button></div>`, {
    alMontar: (m, cerrar) => { $('#b-rel', m).onclick = () => conBoton($('#b-rel', m), async () => {
      const forzar = $('input[name=modo]:checked', m).value === '1';
      const n = await api(`/api/facturas/${id}/releer`, { method: 'POST', body: { forzar_ia: forzar } });
      cerrar(); toast(n.lector_disparo?.ok ? 'En cola: el lector ya se inició' : 'En cola: se procesará en el próximo ciclo del lector'); recargar(n);
    }); },
  });
  const bcp = $('#b-conf-prov');
  if (bcp) bcp.onclick = () => conBoton(bcp, async () => {
    if (!await confirmar('¿Confirmás que el desglose y la cuenta son correctos? Esta factura se usará como modelo para leer las próximas del proveedor.')) return;
    const n = await guardar({ confirmar_proveedor: true });
    const av = n.confirmacion?.avisos || [];
    toast(`Proveedor configurado (v${n.confirmacion?.version}). ${av.length ? av[0] : 'Sus próximas facturas se procesarán automáticamente.'}`);
    recargar(n);
  });
  const besf = $('#b-esfac');
  if (besf) besf.onclick = () => conBoton(besf, async () => { const n = await api(`/api/facturas/${id}/es-factura`, { method: 'POST', body: {} }); toast('En cola para una nueva lectura con IA'); recargar(n); });
  const bdnf = $('#b-descnf');
  if (bdnf) bdnf.onclick = () => conBoton(bdnf, async () => { await api('/api/facturas/descartar', { method: 'POST', body: { ids: [Number(id)] } }); toast('Descartada'); recargar(await api('/api/facturas/' + id)); });
  const brz = $('#b-rechazar');
  if (brz) brz.onclick = async () => {
    const motivo = await pedirTexto({ titulo: 'Rechazar factura', ayuda: 'No se borra: queda registrada como rechazada con este motivo.', etiqueta: 'Motivo', boton: 'Rechazar' });
    // 2.30.0: se vuelve a la bandeja al instante; el rechazo se guarda por detrás
    if (motivo) { toast('Factura rechazada'); S.cnt = null; location.hash = '#/bandeja';
      api(`/api/facturas/${id}/rechazar`, { method: 'POST', body: { motivo } }).catch(e => toast(`No se rechazó la factura #${id}: ${e.message}`, true)); }
  };
  const bre = $('#b-reabrir');
  if (bre) bre.onclick = () => conBoton(bre, async () => recargar(await api(`/api/facturas/${id}/reabrir`, { method: 'POST' })));
  const bac = $('#b-aclar');
  if (bac) bac.onclick = async () => {
    const msj = await pedirTexto({ titulo: 'Pedir aclaración al proveedor', ayuda: 'Se responde el mismo hilo de mail desde la casilla de facturas.', etiqueta: 'Mensaje', boton: 'Enviar mail', minimo: 10,
      valor: `Hola, recibimos la factura ${TIPOS[r.datos?.comprobante?.tipo_arca] || ''} ${r.datos ? nroCbte({ pto_vta: r.datos.comprobante?.pto_vta, numero: r.datos.comprobante?.numero }) : ''}. Necesitamos que nos confirmen: ` });
    if (msj) { toast('Enviando el mail al proveedor…');
      api(`/api/facturas/${id}/aclaracion`, { method: 'POST', body: { mensaje: msj } }).then(n => { toast('Mail enviado al proveedor'); if (location.hash === `#/factura/${id}`) recargar(n); }).catch(e => toast('No se envió el mail: ' + e.message, true)); }
  };
  const ben = $('#b-enviar');
  if (ben) ben.onclick = () => conBoton(ben, async () => {
    if (!await confirmar('¿Enviar este comprobante a Shares? Se agregará a la cola y se enviará en segundo plano.')) return;
    const res = await api('/api/shares/encolar', { method: 'POST', body: { ids: [id] } });
    if (res.encoladas.length) toast('En cola: se enviará en segundo plano');
    else toast(res.rechazadas[0]?.message || 'No se pudo encolar', true);
    S.cnt = null; api('/api/facturas/' + id).then(n => { if (location.hash === `#/factura/${id}`) recargar(n); }).catch(() => null);
  });
  $$('[data-aceptar]', el).forEach(b => b.onclick = async () => {
    const comentario = await pedirTexto({ titulo: `Aceptar ${b.dataset.aceptar}`, ayuda: 'La factura sigue el circuito con esta excepción aceptada. Queda registrado quién y por qué.', boton: 'Aceptar excepción' });
    if (comentario) conBoton(b, async () => recargar(await api(`/api/facturas/${id}/aceptar`, { method: 'POST', body: { codigo: b.dataset.aceptar, comentario } })));
  });
  const balta = $('#b-alta-prov');
  if (balta) balta.onclick = () => modalProveedor({
    cuit: r.datos?.emisor?.cuit, razon_social: r.datos?.emisor?.razon_social,
    condicion_iva: ['A', 'M'].includes(r.datos?.comprobante?.letra) ? 73 : '',
    cuenta_default: r.datos?.imputacion?.codigo_concepto || '',
  }, true, async () => recargar(await api(`/api/facturas/${id}/validar`, { method: 'POST' })));
}

// ---------------------------------------------------------------------------
//  Envío a Shares (aprobador)
// ---------------------------------------------------------------------------
async function vistaShares(el) {
  const [r] = await Promise.all([api('/api/facturas?estado=lista,error_shares&limite=500&orden=vto'), cuentas().catch(() => [])]);
  const ORIG = { manual: 'elegida', regla: 'regla', shares: 'Shares', proveedor: 'maestro', ia: 'Gemini' };
  const celdaCuenta = (f) => `<td class="td-cuenta"><input class="in-cuenta mono" list="dl-cuentas" data-cta="${f.id}" value="${esc(f.cuenta ?? '')}" placeholder="Cuenta" aria-label="Cuenta de la factura #${f.id}">
    <small class="sub-celda" data-den="${f.id}">${esc(f.cuenta_denominacion || nombreCuenta(f.cuenta) || 'Sin cuenta')}${f.imputacion_origen ? ` · ${esc(ORIG[f.imputacion_origen] || f.imputacion_origen)}` : ''}</small>
    <button type="button" class="btn-link small obs-btn" data-obs="${f.id}" title="${esc(f.obs_shares || 'Agregar observaciones para Shares')}">${f.obs_shares ? 'Obs.: ' + esc(String(f.obs_shares).slice(0, 28)) + (String(f.obs_shares).length > 28 ? '…' : '') : '+ Observaciones'}</button></td>`;
  el.innerHTML = `<div class="encabezado"><div><h1>Enviar a Shares</h1><p>Facturas que superaron todos los controles. Verificá la cuenta contable de cada una (se puede modificar desde esta pantalla). Ningún comprobante se registra sin aprobación.</p></div>
    <div class="acciones"><span class="muted" id="sel-info"></span>
      <span class="lote-cuenta hidden" id="lote"><input class="in-cuenta mono" list="dl-cuentas" id="lote-cta" placeholder="Cuenta para las elegidas"><button class="btn btn-chico" id="b-lote">Cambiar cuenta</button></span>
      <button class="btn btn-acento" id="b-env" disabled>${ICO.send}Aprobar y enviar</button></div></div>
    ${datalistCuentas()}
    <div id="cola" style="margin-bottom:16px"></div>
    <div class="panel"><div class="tabla-wrap"><table><thead><tr><th><input type="checkbox" id="todas"></th>${encabezadoFacturas(false).replace('<tr>', '').replace('</tr>', '')}<th>Cuenta</th></tr></thead>
    <tbody>${r.facturas.length ? r.facturas.map(f => `<tr data-id="${f.id}"><td><input type="checkbox" data-sel="${f.id}" data-total="${f.total || 0}"></td>${filasFacturas([f], { conExc: false }).replace(/^<tr[^>]*>/, '').replace(/<\/tr>$/, '')}${celdaCuenta(f)}</tr>`).join('') : '<tr><td colspan="9" class="vacio">No hay comprobantes listos para enviar.</td></tr>'}</tbody></table></div></div>
    <div id="resultado"></div>`;
  const existe = (v) => !S.cuentas?.length || S.cuentas.some(c => String(c.codigo_concepto) === String(v).trim());
  // 2.30.0: la cuenta se ve cambiada al instante; se guarda y revalida por detrás. Si alguna queda con observaciones, se avisa y se actualiza la lista.
  const cambiar = (ids, cod, antes = {}) => {
    ids.forEach(id => { const s = $(`[data-den="${id}"]`); if (s) s.textContent = `${nombreCuenta(cod) || ''} · elegida`; const i = $(`[data-cta="${id}"]`); if (i) { i.value = cod; i.dataset.ant = cod; } });
    toast(`Cuenta ${cod} en ${plu(ids.length, 'factura', 'facturas')}`);
    api('/api/facturas/cuenta', { method: 'POST', body: { ids, codigo_concepto: Number(cod) } }).then(res => {
      const mal = res.resultados.filter(x => !x.ok || x.estado !== 'lista');
      if (mal.length) { toast(`Cuenta ${cod} guardada. ${plu(mal.length, 'factura quedó', 'facturas quedaron')} con observaciones.`, true); if (location.hash.includes('shares')) vistaShares(el); }
    }).catch(e => {
      toast('No se guardó la cuenta: ' + e.message, true);
      ids.forEach(id => { const i = $(`[data-cta="${id}"]`); if (i && antes[id] !== undefined) { i.value = antes[id]; i.dataset.ant = antes[id]; const s = $(`[data-den="${id}"]`); if (s) s.textContent = nombreCuenta(antes[id]) || 'Sin cuenta'; } });
    });
  };
  $$('[data-obs]').forEach(b => b.onclick = async () => {
    const f = r.facturas.find(x => String(x.id) === b.dataset.obs);
    const v = await pedirTexto({ titulo: 'Observaciones para Shares', ayuda: 'Se agregan al comienzo de las observaciones del comprobante en Shares, antes del número de comprobante y la referencia a la app. Máximo 150 caracteres. Dejalo vacío para quitarlas.', etiqueta: 'Observaciones', boton: 'Guardar', minimo: 0, valor: f?.obs_shares || '' });
    if (v === null) return;
    const pinta = (o) => { b.textContent = o ? 'Obs.: ' + o.slice(0, 28) + (o.length > 28 ? '…' : '') : '+ Observaciones'; b.title = o || 'Agregar observaciones para Shares'; };
    const ant = f?.obs_shares || '', nuevo = v.trim().slice(0, 150);
    if (f) f.obs_shares = nuevo; pinta(nuevo); toast(nuevo ? 'Observaciones guardadas' : 'Observaciones eliminadas');
    api(`/api/facturas/${b.dataset.obs}/observaciones`, { method: 'POST', body: { texto: nuevo } })
      .then(x => { if (f) f.obs_shares = x.observaciones; pinta(x.observaciones || ''); })
      .catch(e => { if (f) f.obs_shares = ant; pinta(ant); toast('No se guardaron las observaciones: ' + e.message, true); });
  });
  $$('[data-cta]').forEach(inp => {
    inp.onclick = (e) => e.stopPropagation();
    inp.onfocus = () => { inp.dataset.ant = inp.value; };
    inp.onchange = async () => {
      const v = inp.value.trim();
      if (!v || v === inp.dataset.ant) return;
      if (!existe(v)) { toast(`La cuenta ${v} no está en el plan`, true); inp.value = inp.dataset.ant || ''; return; }
      cambiar([Number(inp.dataset.cta)], v, { [inp.dataset.cta]: inp.dataset.ant || '' });
    };
    inp.oninput = () => { const s = $(`[data-den="${inp.dataset.cta}"]`); if (s && existe(inp.value) && inp.value) s.textContent = nombreCuenta(inp.value); };
  });
  $('#b-lote').onclick = () => {
    const v = $('#lote-cta').value.trim();
    const ids = $$('[data-sel]:checked').map(c => Number(c.dataset.sel));
    if (!v || !existe(v)) return toast('Elegí una cuenta del plan', true);
    cambiar(ids, v, Object.fromEntries(ids.map(id => [id, $(`[data-cta="${id}"]`)?.value || ''])));
  };
  const info = () => {
    const sel = $$('[data-sel]:checked');
    const tot = sel.reduce((a, x) => a + Number(x.dataset.total), 0);
    $('#sel-info').textContent = sel.length ? `${sel.length} seleccionadas · ${$$m(tot)}` : '';
    $('#b-env').disabled = !sel.length;
    $('#lote').classList.toggle('hidden', sel.length < 2);
  };
  $('#todas').onchange = (e) => { $$('[data-sel]').forEach(c => { c.checked = e.target.checked; }); info(); };
  $$('[data-sel]').forEach(c => c.onchange = info);
  $$('tr[data-id] td:not(:first-child):not(.td-cuenta)').forEach(td => { td.style.cursor = 'pointer'; td.onclick = () => { location.hash = '#/factura/' + td.parentElement.dataset.id; }; });
  $('#b-env').onclick = () => conBoton($('#b-env'), async () => {
    const ids = $$('[data-sel]:checked').map(c => Number(c.dataset.sel));
    if (!await confirmar(`¿Enviar ${plu(ids.length, 'comprobante', 'comprobantes')} a Shares?\n\nSe agregan a la cola y se envían en segundo plano. Podés continuar trabajando o cerrar la pestaña.`)) return;
    const res = await api('/api/shares/encolar', { method: 'POST', body: { ids } });
    toast(`${res.encoladas.length} en cola para Shares${res.rechazadas.length ? ` · ${res.rechazadas.length} no se pudieron encolar` : ''}`, !!res.rechazadas.length && !res.encoladas.length);
    await vistaShares(el);
    if (res.rechazadas.length) {
      const nombre = (id) => (r.facturas.find(f => f.id === id)?.razon_social_emisor) || '';
      modal(`<h2 style="margin-bottom:4px">${res.rechazadas.length} no se pudieron encolar</h2><p class="muted" style="margin:0 0 14px">Las demás ya están en cola.</p>
        <div class="tabla-wrap"><table><tbody>${res.rechazadas.map(x => `<tr><td class="mono"><a href="#/factura/${x.id}">#${x.id}</a></td><td>${esc(nombre(x.id))}</td><td class="small">${esc(x.message)}</td></tr>`).join('')}</tbody></table></div>
        <div class="acciones" style="justify-content:flex-end;margin-top:14px"><button class="btn btn-acento" data-ok>Entendido</button></div>`, { ancho: true, alMontar: (m, c) => { $('[data-ok]', m).onclick = c; } });
    }
  });
  montarPanelCola(el, () => vistaShares(el));
}

// Panel "Cola de envío": muestra cuántas faltan, si Shares está en pausa y los últimos resultados.
// Mientras la pantalla está abierta, cada 15 s le da un empujón a la cola (además del cron cada 5 min).
async function montarPanelCola(el, alTerminar) {
  const caja = $('#cola', el); if (!caja) return;
  let antes = null;
  const pintar = (c) => {
    const activas = (c.en_cola || 0) + (c.enviando || 0);
    const rec = c.recientes || [];
    const ok = rec.filter(x => x.ok).length, mal = rec.filter(x => !x.ok);
    if (!activas && !rec.length) { caja.innerHTML = ''; return activas; }
    caja.innerHTML = `<div class="panel panel-pad cola ${activas ? 'activa' : ''}">
      <div class="cola-top">${activas ? '<span class="cargando"></span>' : ICO.check}
        <div><b>${activas ? `Enviando a Shares en segundo plano: ${activas} en cola` : 'Cola vacía: no hay comprobantes pendientes de envío'}</b>
        <div class="small muted">${c.pausa_hasta ? `Shares limitó las solicitudes: el envío se reanuda automáticamente a las ${esc(c.pausa_hasta)}. No se pierde nada.` : activas ? 'Se envían de a uno, con todos los controles. Podés continuar trabajando o cerrar la pestaña.' : 'Últimas 6 horas'} · ${ok} cargadas${mal.length ? ` · <b>${mal.length} con error</b>` : ''}</div></div></div>
      ${mal.length ? `<details class="cola-err"><summary>Ver las que dieron error</summary><table><tbody>${mal.slice(0, 30).map(x => `<tr><td class="mono"><a href="#/factura/${x.id}">#${x.id}</a></td><td>${esc(x.proveedor || '')}</td><td class="small">${esc(x.message || '')}</td></tr>`).join('')}</tbody></table></details>` : ''}
    </div>`;
    return activas;
  };
  const tick = async () => {
    if (!caja.isConnected) return;
    let c; try { c = await api('/api/shares/cola/procesar', { method: 'POST' }); } catch { c = null; }
    if (!caja.isConnected) return;
    if (c) {
      const activas = pintar(c);
      if (antes !== null && activas < antes && alTerminar && !activas) { alTerminar(); return; }
      antes = activas;
      if (!activas) return;
    }
    setTimeout(tick, 15000);
  };
  tick();
}

// ---------------------------------------------------------------------------
//  Proveedores
// ---------------------------------------------------------------------------
async function vistaProveedores(el) {
  await cuentas().catch(() => null);
  el.innerHTML = `<div class="encabezado"><div><h1>Proveedores</h1><p>Maestro de proveedores: CUIT, condición frente al IVA, CBU y cuenta habitual. Seleccioná un proveedor para ver su ficha.</p></div>
    <div class="acciones">${puede('aprobador') ? `<button class="btn" id="b-nuevo">${ICO.user}Nuevo proveedor</button>` : ''}${puede('admin') ? `<button class="btn" id="b-sh">${ICO.refresh}Traer cuentas desde Shares</button><button class="btn btn-negro" id="b-imp">${ICO.upload}Importar Excel</button>` : ''}</div></div>
    <div class="panel"><div class="filtros"><div class="campo ancho"><label>Buscar</label><input id="q" placeholder="Razón social, CUIT o código Shares"></div></div>
    <div class="tabla-wrap"><table class="tabla-provs"><thead><tr><th>Proveedor</th><th>CUIT</th><th>Cód. Shares</th><th>Cond. IVA</th><th>Cuenta por defecto</th><th>CBU</th><th>Lectura</th><th class="num">Facturas</th><th>Estado</th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const cargar = async () => {
    const r = await api('/api/proveedores?q=' + encodeURIComponent($('#q').value.trim()));
    $('#tb').innerHTML = r.proveedores.length ? r.proveedores.map(p => `<tr class="click" data-cuit="${p.cuit}">
      <td><div class="prov">${cuad(p.razon_social)}<div><b>${esc(p.razon_social)}</b></div></div></td><td class="mono">${fmtCuit(p.cuit)}</td><td class="mono">${esc(p.codigo_shares || '—')}</td><td class="mono">${esc(p.condicion_iva ?? '—')}</td>
      <td class="celda-cuenta"><span class="mono">${esc(p.cuenta_default || '—')}</span>${p.cuenta_denominacion ? `<small>${esc(p.cuenta_denominacion)}</small>` : ''}</td>
      <td class="mono small">${p.cbu ? '···' + esc(p.cbu.slice(-6)) : '—'}</td><td>${p.config_version ? `<span class="badge b-ok">config v${p.config_version}</span>` : '<span class="badge b-aviso">sin configurar</span>'}</td><td class="num">${p.facturas}</td>
      <td>${p.activo ? '<span class="badge b-ok">activo</span>' : '<span class="badge b-aviso">inactivo</span>'}</td></tr>`).join('')
      : '<tr><td colspan="9" class="vacio">No hay proveedores. Importá el maestro desde un Excel exportado de Shares.</td></tr>';
    $$('#tb tr[data-cuit]').forEach(tr => tr.onclick = () => { location.hash = '#/proveedor/' + tr.dataset.cuit; });
  };
  let deb;
  $('#q').oninput = () => { clearTimeout(deb); deb = setTimeout(cargar, 300); };
  const bn = $('#b-nuevo'); if (bn) bn.onclick = () => modalProveedor({}, true, cargar);
  const bi = $('#b-imp'); if (bi) bi.onclick = () => modalImportar('proveedores', cargar);
  const bs = $('#b-sh'); if (bs) bs.onclick = () => modalCuentasShares(cargar);
  await cargar();
}

// Recorre el maestro y deja como cuenta por defecto la que cada proveedor tiene más usada en Shares (solo lectura en Shares)
function modalCuentasShares(alTerminar) {
  modal(`<h2>Traer cuentas desde Shares</h2>
    <p class="muted">Para cada proveedor del maestro se consultan sus últimas facturas registradas en Shares (solo lectura, no se carga nada) y se deja como <b>cuenta por defecto</b> la que más usó. Los proveedores sin facturas en Shares quedan como están. También aprende qué cuentas usa Shares para cada percepción.</p>
    <p class="small muted">Con el maestro completo, el proceso puede demorar: mantené esta ventana abierta. Si se interrumpe, presioná "Empezar" y continúa desde donde quedó.</p>
    <div class="acciones"><button class="btn btn-negro" id="cs-ir">Empezar</button><button class="btn" id="cs-stop" disabled>Pausar</button></div>
    <div id="cs-prog" class="small" style="margin-top:12px"></div><div id="cs-res" class="small" style="margin-top:8px;max-height:300px;overflow:auto"></div>`, {
    ancho: true,
    alMontar: (el) => {
      const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
      const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, String(v)); } catch { /* sin storage */ } };
      // Avance: último CUIT procesado (y, por compatibilidad, el número viejo)
      let parar = false, desde = Number(leer('cs_desde') || 0), despues = leer('cs_despues') || '', total = Number(leer('cs_total') || 0);
      const cambios = [];
      let sinHist = 0, iguales = 0, errores = [], esperas = 0;
      // Ritmo (criterio de Juan): lotes de 5 con 5 s de pausa hasta juntar 30; después 1 minuto de espera y vuelta a empezar
      const TANDA = 30, PAUSA_LOTE = 5, ESPERA_TANDA = 60;
      let usadas = 0;
      // Reloj en un Web Worker: Chrome frena los timers de las pestañas en segundo plano (hasta 1 por minuto),
      // pero no los de un worker. Así el ritmo se mantiene aunque estés en otra pestaña.
      let reloj = null;
      try {
        reloj = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data.id),e.data.ms)'], { type: 'text/javascript' })));
      } catch { reloj = null; }
      const esperando = new Map(); let idEspera = 0;
      if (reloj) reloj.onmessage = (e) => { const ok = esperando.get(e.data); esperando.delete(e.data); ok && ok(); };
      const dormir = (ms) => new Promise(ok => {
        if (!reloj) return setTimeout(ok, ms);
        const id = ++idEspera; esperando.set(id, ok); reloj.postMessage({ id, ms });
      });
      // Espera con texto: un solo timer (no uno por segundo) y el contador se calcula con la hora real
      const esperar = async (seg, nodoId, texto) => {
        const fin = Date.now() + seg * 1000;
        while (!parar) {
          const falta = Math.ceil((fin - Date.now()) / 1000);
          if (falta <= 0) break;
          const n = $('#' + nodoId, el); if (n) n.textContent = texto(falta);
          await dormir(Math.min(1000, falta * 1000));
        }
      };
      const pintar = (r) => {
        $('#cs-prog', el).innerHTML = `<b>${Math.min(r.siguiente, r.total)} de ${r.total}</b> proveedores revisados · ${cambios.length} cuentas actualizadas · ${iguales} ya estaban bien · ${sinHist} sin facturas en Shares${errores.length ? ` · <span style="color:#b42318">${errores.length} con error</span>` : ''}`;
        const tipos = [...new Set(errores.map(e => e.replace(/^\d+:\s*/, '')))].slice(0, 5);
        $('#cs-res', el).innerHTML = (tipos.length ? `<div style="color:#b42318;margin-bottom:8px"><b>Errores de Shares:</b><br>${tipos.map(esc).join('<br>')}</div>` : '') + cambios.slice(-200).reverse().map(c => `<div>${esc(c.razon_social)} <span class="mono">${fmtCuit(c.cuit)}</span>: ${esc(c.antes ?? '—')} → <b class="mono">${esc(c.ahora)}</b> <span class="muted">(${c.veces} de ${c.de})</span></div>`).join('');
      };
      $('#cs-stop', el).onclick = () => { parar = true; };
      $('#cs-ir', el).onclick = async () => {
        $('#cs-ir', el).disabled = true; $('#cs-stop', el).disabled = false; parar = false;
        try {
          while (!parar) {
            let r;
            for (let intento = 0; ; intento++) {
              try { r = await api('/api/proveedores/sincronizar-shares', { method: 'POST', body: { desde, despues, total, hechos: desde, lote: 5 } }); break; }
              catch (e) { if (intento >= 2) throw e; await dormir(3000); }
            }
            const hay429 = r.errores.some(e => /HTTP 429/.test(e));
            if (hay429 && esperas < 20) {
              // Límite de consultas de Shares: se guarda lo que salió bien, se espera un minuto y se repite el lote
              cambios.push(...r.actualizados);
              esperas++;
              $('#cs-prog', el).insertAdjacentHTML('beforeend', '<p id="cs-espera" class="muted"></p>');
              await esperar(ESPERA_TANDA, 'cs-espera', (s) => `Shares limitó la consulta ${usadas + 1} del lote: se reanuda en ${s} s con un lote nuevo.`);
              usadas = 0;
              $('#cs-espera', el).remove();
              continue;
            }
            cambios.push(...r.actualizados); sinHist += r.sin_historial; iguales += r.iguales; errores.push(...r.errores);
            const loteEntero = r.errores.length && r.errores.length >= (r.siguiente - r.desde);
            if (!loteEntero) { desde = r.siguiente; despues = r.ultimo || despues; total = r.total; guardar('cs_desde', desde); guardar('cs_despues', despues); guardar('cs_total', total); }
            pintar(r);
            if (!r.errores.length) esperas = 0;
            usadas += Math.max(1, r.siguiente - r.desde);
            if (!r.fin) {
              const espera = usadas >= TANDA ? ESPERA_TANDA : PAUSA_LOTE;
              $('#cs-prog', el).insertAdjacentHTML('beforeend', '<p id="cs-ritmo" class="muted"></p>');
              await esperar(espera, 'cs-ritmo', (s) => usadas >= TANDA ? `Lote de ${TANDA} completo: continúa en ${s} s` : `${usadas} de ${TANDA} consultas en este lote · próximo lote en ${s} s`);
              $('#cs-ritmo', el).remove();
              if (usadas >= TANDA) usadas = 0;
            }
            if (loteEntero) {   // falló todo el lote: algo pasa con Shares → se pausa en vez de seguir de largo
              $('#cs-prog', el).insertAdjacentHTML('beforeend', '<p style="color:#b42318">Shares rechazó el lote completo: proceso en pausa. Revisá el error a continuación y presioná "Empezar" más tarde para retomar.</p>');
              break;
            }
            if (r.fin) {
              guardar('cs_desde', null); guardar('cs_despues', null); guardar('cs_total', null);
              const fis = Object.entries(r.fiscal || {});
              $('#cs-prog', el).insertAdjacentHTML('beforeend', `<p><b>Listo.</b>${fis.length ? ` Cuentas de percepciones aprendidas: ${fis.map(([id, c]) => `id ${esc(id)} → <span class="mono">${esc(c)}</span>`).join(' · ')}` : ''}</p>`);
              toast('Cuentas actualizadas desde Shares');
              alTerminar && alTerminar();
              break;
            }
          }
        } catch (e) { toast(e.message, true); }
        $('#cs-ir', el).disabled = false; $('#cs-stop', el).disabled = true;
        if (parar) $('#cs-prog', el).insertAdjacentHTML('beforeend', '<p class="muted">En pausa. Presioná "Empezar" para continuar.</p>');
      };
    },
  });
}

function modalProveedor(p, nuevo, alGuardar, extra = null) {
  const edit = puede('aprobador');
  const dis = edit ? '' : 'disabled';
  modal(`<h2>${nuevo ? 'Nuevo proveedor' : esc(p.razon_social)}</h2>${datalistCuentas()}
    <form id="f-prov">
      <div class="fila"><div class="campo"><label>CUIT</label><input name="cuit" class="mono" value="${esc(p.cuit || '')}" ${nuevo ? '' : 'disabled'} required></div>
        <div class="campo"><label>Código en Shares</label><input name="codigo_shares" value="${esc(p.codigo_shares || '')}" ${dis}></div></div>
      <div class="campo"><label>Razón social</label><input name="razon_social" value="${esc(p.razon_social || '')}" ${dis} required></div>
      <div class="fila"><div class="campo"><label>Condición IVA (código Shares)</label><input name="condicion_iva" class="mono" value="${esc(p.condicion_iva ?? '')}" ${dis} placeholder="73 = Resp. Inscripto"></div>
        <div class="campo"><label>Días de pago</label><input name="dias_pago" class="mono" value="${esc(p.dias_pago ?? '')}" ${dis}></div></div>
      <div class="fila"><div class="campo"><label>Cuenta por defecto</label><input name="cuenta_default" list="dl-cuentas" class="mono" value="${esc(p.cuenta_default ?? '')}" ${dis}></div>
        <div class="campo"><label>Estado</label><select name="activo" ${dis}><option value="1" ${p.activo !== 0 ? 'selected' : ''}>Activo</option><option value="0" ${p.activo === 0 ? 'selected' : ''}>Inactivo</option></select></div></div>
      <div class="fila"><div class="campo"><label>CBU ${puede('admin') ? '' : '(solo admin)'}</label><input name="cbu" class="mono" value="${esc(p.cbu || '')}" ${puede('admin') ? '' : 'disabled'}></div>
        <div class="campo"><label>Alias</label><input name="alias_cbu" value="${esc(p.alias_cbu || '')}" ${dis}></div></div>
      ${puede('admin') ? '<label class="check"><input type="checkbox" name="cbu_validado_por_telefono"> Si cambié el CBU: lo validé por teléfono con el proveedor</label>' : ''}
      <div class="campo"><label>Notas</label><textarea name="notas" ${dis}>${esc(p.notas || '')}</textarea></div>
      ${edit ? '<div class="acciones"><button class="btn btn-negro" type="submit">Guardar</button></div>' : ''}
    </form>
    ${extra ? `<h3 style="margin:20px 0 8px">Configuración de lectura</h3>
      ${(extra.plantillas || []).length ? (extra.plantillas || []).map(pl => `<div class="excepcion ${pl.estado === 'activa' ? '' : 'aceptada'}"><div class="txt">
        <div class="cod">v${pl.version} · ${esc(pl.estado)} · ${esc(pl.config.modo === 'cuadre' ? 'por cuadre aritmético' : 'por etiquetas')}${pl.config.sin_iva ? ' · sin IVA discriminado' : ''}</div>
        <div class="small">${[...(pl.config.gravado || []).map(g => `IVA ${g.alicuota}% ← “${esc(g.etiqueta_iva || g.clave_iva)}”${g.etiqueta_neto ? ` · neto ← “${esc(g.etiqueta_neto)}”` : ''}`),
          ...(pl.config.etiqueta_neto_total ? [`Neto ← “${esc(pl.config.etiqueta_neto_total)}”`] : []),
          ...(pl.config.extras || []).map(e => `${esc(e.cls)}${e.jurisdiccion ? ' ' + esc(e.jurisdiccion) : ''} ← “${esc(e.etiqueta || e.clave)}”`),
          ...(pl.config.vto_clave ? [`Vencimiento ← “${esc(pl.config.vto_clave)}”`] : [])].join('<br>') || 'Sin campos'}</div>
        <div class="small muted">${esc(pl.usos)} usos · ${esc(pl.fallos)} con cambio de formato · aprobada por ${esc(persona(pl.aprobada_por) || '—')} ${fmtFH(pl.aprobada_at)} · aprendida de la factura <a href="#/factura/${pl.factura_origen_id}">#${pl.factura_origen_id}</a></div></div>
        ${pl.estado === 'activa' && puede('admin') ? `<button class="btn btn-chico btn-rojo" data-desact="${pl.id}">Desactivar</button>` : ''}</div>`).join('')
      : '<p class="muted small">Sin configuración. Se genera al validar su primera factura.</p>'}
      <h3 style="margin:20px 0 8px">Reglas de imputación</h3>
      <table><tbody>${(extra.reglas || []).map(rg => `<tr><td>${rg.palabra_clave ? `si contiene “${esc(rg.palabra_clave)}”` : '<i>siempre</i>'}</td><td class="mono">${rg.codigo_concepto}</td><td class="small muted">${esc(rg.denominacion || '')}</td><td>${puede('aprobador') ? `<button class="btn btn-chico btn-rojo" data-borrar-regla="${rg.id}">Borrar</button>` : ''}</td></tr>`).join('') || '<tr><td class="muted">Sin reglas. Se crean desde la factura al confirmar la cuenta.</td></tr>'}</tbody></table>
      <h3 style="margin:20px 0 8px">Historial</h3><div class="small">${(extra.auditoria || []).slice(0, 15).map(a => `<div>${fmtFH(a.ts)} · ${esc(persona(a.usuario))} · ${esc(a.accion)} ${esc(a.campo || '')}: ${esc(a.valor_anterior ?? '')} → ${esc(a.valor_nuevo ?? '')}</div>`).join('') || '<span class="muted">—</span>'}</div>` : ''}`, {
    ancho: !!extra,
    alMontar: (el, cerrar) => {
      $('#f-prov', el).onsubmit = (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(e.target));
        const cuit = String(fd.cuit || p.cuit || '').replace(/\D/g, '');
        const body = { ...fd, activo: fd.activo === '1', cbu_validado_por_telefono: !!fd.cbu_validado_por_telefono };
        delete body.cuit;
        if (!puede('admin')) delete body.cbu;
        conBoton($('button[type=submit]', el), async () => {
          await api('/api/proveedores/' + cuit, { method: 'PUT', body });
          toast('Proveedor guardado. Se revalidaron sus facturas pendientes.'); cerrar(); alGuardar && alGuardar();
        });
      };
      $$('[data-desact]', el).forEach(b => b.onclick = () => conBoton(b, async () => {
        if (!await confirmar('¿Desactivar la configuración? La próxima factura de este proveedor se lee como si fuera nuevo.')) return;
        await api('/api/plantillas/' + b.dataset.desact, { method: 'PUT', body: { estado: 'desactivada' } }); toast('Configuración desactivada'); cerrar(); alGuardar && alGuardar();
      }));
      $$('[data-borrar-regla]', el).forEach(b => b.onclick = () => conBoton(b, async () => {
        if (!await confirmar('¿Borrar la regla?')) return;
        await api('/api/reglas/' + b.dataset.borrarRegla, { method: 'DELETE' }); b.closest('tr').remove(); toast('Regla borrada');
      }));
    },
  });
}

// Importador genérico de Excel con mapeo de columnas
const MAPEOS = {
  proveedores: {
    titulo: 'Importar proveedores', endpoint: '/api/proveedores/importar',
    ayuda: 'Exportá el maestro de proveedores de Shares a Excel. Los CBU existentes nunca se pisan desde el archivo.',
    campos: { cuit: /cuit/i, razon_social: /raz[oó]n|nombre|denominaci/i, codigo_shares: /^c[oó]d|codigo|id prov/i, condicion_iva: /condici[oó]n.*iva|cond\.? ?iva|^iva/i, cuenta_default: /cuenta|concepto|imputaci/i, dias_pago: /d[ií]as|plazo/i, cbu: /^cbu/i, alias_cbu: /alias/i },
    obligatorios: ['cuit', 'razon_social'],
  },
  cuentas: {
    titulo: 'Importar plan de cuentas', endpoint: '/api/cuentas/importar',
    ayuda: 'Columnas: código de concepto (codigo_concepto) y denominación. Las de retenciones/percepciones/IVA quedan fuera del selector de gasto.',
    campos: { codigo_concepto: /c[oó]d|concepto|cuenta/i, denominacion: /denominaci|descripci|nombre/i },
    obligatorios: ['codigo_concepto', 'denominacion'],
  },
};
function modalImportar(tipo, alTerminar) {
  const cfg = MAPEOS[tipo];
  modal(`<h2>${cfg.titulo}</h2><p class="muted">${cfg.ayuda}</p>
    <label class="drop"><input type="file" id="f-xls" accept=".xlsx,.xls,.csv" hidden>Elegí el archivo Excel o CSV</label><div id="map"></div>`, {
    ancho: true,
    alMontar: (el, cerrar) => {
      $('#f-xls', el).onchange = async (e) => {
        try {
          const filas = (await leerPlanilla(e.target.files[0])).filter(f => f.some(x => String(x).trim()));
          // fila de encabezados = la primera con ≥2 coincidencias
          let hi = filas.findIndex(f => Object.values(cfg.campos).filter(re => f.some(x => re.test(String(x)))).length >= 2);
          if (hi < 0) hi = 0;
          const enc = filas[hi].map(String);
          const usado = new Set();
          const auto = Object.fromEntries(Object.entries(cfg.campos).map(([k, re]) => { const i = enc.findIndex((h, j) => !usado.has(j) && re.test(h)); if (i >= 0) usado.add(i); return [k, i]; }));
          const datos = filas.slice(hi + 1);
          $('#map', el).innerHTML = `<p class="small">${datos.length} filas. Revisá qué columna va en cada campo:</p>
            <div class="fila">${Object.keys(cfg.campos).map(k => `<div class="campo"><label>${k}${cfg.obligatorios.includes(k) ? ' *' : ''}</label><select data-campo="${k}"><option value="-1">— no importar —</option>${enc.map((h, i) => `<option value="${i}" ${auto[k] === i ? 'selected' : ''}>${esc(h || 'Col ' + (i + 1))}</option>`).join('')}</select></div>`).join('')}</div>
            <div class="tabla-wrap" style="max-height:200px"><table><thead><tr>${enc.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${datos.slice(0, 5).map(f => `<tr>${f.map(x => `<td class="small">${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
            <div class="acciones" style="margin-top:12px"><button class="btn btn-negro" id="b-go">Importar ${datos.length} filas</button></div><div id="imp-res" class="small"></div>`;
          $('#b-go', el).onclick = () => conBoton($('#b-go', el), async () => {
            const m = Object.fromEntries($$('[data-campo]', el).map(s => [s.dataset.campo, Number(s.value)]));
            for (const k of cfg.obligatorios) if (m[k] < 0) throw new Error(`Falta mapear ${k}.`);
            const out = datos.map(f => Object.fromEntries(Object.entries(m).filter(([, i]) => i >= 0).map(([k, i]) => [k, String(f[i] ?? '').trim()])));
            let res = { creados: 0, actualizados: 0, cantidad: 0, errores: [], conflictos_cbu: [] };
            for (let i = 0; i < out.length; i += 400) {
              const r = await api(cfg.endpoint, { method: 'POST', body: { filas: out.slice(i, i + 400) } });
              res.creados += r.creados || 0; res.actualizados += r.actualizados || 0; res.cantidad += r.cantidad || 0;
              res.errores.push(...(r.errores || [])); res.conflictos_cbu.push(...(r.conflictos_cbu || []));
            }
            $('#imp-res', el).innerHTML = `<p><b>Listo.</b> ${tipo === 'cuentas' ? res.cantidad + ' cuentas' : `${res.creados} nuevos · ${res.actualizados} actualizados`}</p>
              ${res.errores.length ? `<details><summary>${res.errores.length} con error</summary>${res.errores.map(esc).join('<br>')}</details>` : ''}
              ${res.conflictos_cbu.length ? `<details open><summary>${res.conflictos_cbu.length} CBU distintos (no se tocaron)</summary>${res.conflictos_cbu.map(esc).join('<br>')}</details>` : ''}`;
            if (tipo === 'cuentas') S.cuentas = null;
            alTerminar && alTerminar();
          });
        } catch (err) { toast(err.message, true); }
      };
      void cerrar;
    },
  });
}

// ---------------------------------------------------------------------------
//  Admin
// ---------------------------------------------------------------------------
async function vistaAdmin(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Configuración</h1><p>Conexiones, plan de cuentas, ajustes, inteligencia artificial y auditoría.</p></div></div>
    <div class="panel"><div class="tabs" id="atabs">${['Salud', 'Cuentas', 'Configuración', 'IA', 'Para revisar', 'Auditoría'].map((t, i) => `<button data-t="${i}">${t}</button>`).join('')}</div><div id="acont" class="panel-pad"></div></div>`;
  const tabs = [adminSalud, adminCuentas, adminConfig, adminGastoIA, adminRevision, adminAuditoria];
  const ir = async (i) => {
    try { sessionStorage.setItem('cfg_tab:ar', String(i)); } catch { /* sin storage */ }
    $$('#atabs button').forEach(b => b.classList.toggle('activo', b.dataset.t === String(i)));
    $('#acont').innerHTML = '<span class="cargando"></span>';
    try { await tabs[i]($('#acont')); } catch (e) { $('#acont').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  };
  $$('#atabs button').forEach(b => b.onclick = () => ir(Number(b.dataset.t)));
  let t0 = 0; try { t0 = Number(sessionStorage.getItem('cfg_tab:ar')) || 0; } catch { /* sin storage */ }
  ir(tabs[t0] ? t0 : 0);
}

// ---------------------------------------------------------------------------
//  Estado de la lectura automática (worker gemini-luccianos) — mismo bloque en las tres apps
//  g = respuesta de /salud de gemini-luccianos para esta app; extras = [[título, valor], ...]
// ---------------------------------------------------------------------------
const SG_ICO = {
  ok: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  pausa: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  mal: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>',
};
const SG_ESTADOS = {
  disponible: ['ok', 'Disponible'], cuota_diaria_agotada: ['mal', 'Cuota diaria agotada'], sin_cuota_gratuita: ['pausa', 'Sin cuota gratuita'],
  en_pausa_por_minuto: ['pausa', 'En pausa (cuota por minuto)'], enfermo: ['pausa', 'En pausa por fallas'], no_disponible: ['mal', 'Ya no existe'],
  sin_credito: ['mal', 'Sin crédito o facturación'],
};
const SG_CATEGORIAS = {
  cuota_minuto: 'Cuota por minuto', cuota_dia: 'Cuota diaria agotada', sin_acceso_gratis: 'Sin cuota gratuita', sobrecarga: 'Saturado',
  error_servidor: 'Error del servicio (500)', sin_credito: 'Sin crédito o facturación', tope_mensual: 'Tope mensual alcanzado', config_temperatura: 'Configuración no aceptada', timeout: 'No respondió a tiempo', red: 'Sin conexión', sin_tiempo: 'Se acabó el tiempo',
  modelo_inexistente: 'Modelo inexistente', sin_modelos: 'Sin modelos disponibles', archivo_invalido: 'Archivo ilegible', archivo_grande: 'Archivo muy grande',
  bloqueo_seguridad: 'Bloqueo de seguridad', respuesta_cortada: 'Respuesta cortada', json_invalido: 'JSON inválido', respuesta_invalida: 'Respuesta inválida',
  respuesta_vacia: 'Respuesta vacía', clave_invalida: 'Clave inválida', region_no_soportada: 'Región no habilitada', solicitud_invalida: 'Solicitud inválida',
  config_thinking: 'Configuración no aceptada', config_esquema: 'Configuración no aceptada',
};
function htmlSaludGemini(g, extras = []) {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = (s) => { const d = new Date(String(s || '').replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(String(s)) ? '' : 'Z')); return isNaN(d) ? e(s) : d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }); };
  const tono = { ok: 'color:#2e7d32;background:rgba(46,125,50,.10)', pausa: 'color:#9a6a12;background:rgba(179,121,31,.12)', mal: 'color:#b3261e;background:rgba(179,38,30,.10)' };
  const chip = (t, txt) => `<span style="display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;${tono[t]}">${SG_ICO[t]}${e(txt)}</span>`;
  const caja = 'border:1px solid rgba(127,127,127,.22);border-radius:12px;padding:14px 16px;margin:0 0 12px';
  const th = 'text-align:left;font-size:12px;font-weight:600;opacity:.65;padding:6px 8px;border-bottom:1px solid rgba(127,127,127,.22)';
  const td = 'padding:7px 8px;border-bottom:1px solid rgba(127,127,127,.12);vertical-align:top';
  if (!g || g.error) return `<div style="${caja}"><b>Lectura automática</b><p style="margin:6px 0 0">${chip('mal', 'Sin conexión')} ${e(g?.error || 'El servicio de lectura no respondió.')}</p></div>`;
  const filas = (lista) => (lista || []).map(m => {
    const [t, txt] = SG_ESTADOS[m.estado] || ['pausa', m.estado];
    return `<tr><td style="${td};font-family:ui-monospace,monospace;font-size:12.5px">${e(m.modelo)}</td><td style="${td}">${e(m.familia)}</td>
      <td style="${td}">${chip(t, txt)}${m.hasta_ar ? `<div style="font-size:12px;opacity:.7;margin-top:3px">hasta ${e(m.hasta_ar)}</div>` : ''}${m.ultimo_error && m.estado === 'enfermo' ? `<div style="font-size:12px;opacity:.7">${e(SG_CATEGORIAS[m.ultimo_error] || m.ultimo_error)}</div>` : ''}</td>
      <td style="${td};text-align:right;font-variant-numeric:tabular-nums">${m.llamadas_hoy}${m.limite_dia ? ` <span style="opacity:.6">/ ${m.limite_dia}</span>` : ''}</td>
      <td style="${td};text-align:right;font-variant-numeric:tabular-nums">${m.errores_hoy}</td></tr>`;
  }).join('');
  const disponibles = (g.cadena_rapido || []).filter(m => m.estado === 'disponible').length;
  const estadoGeneral = !g.clave_cargada ? chip('mal', 'Falta la clave') : disponibles ? chip('ok', `${disponibles} de ${(g.cadena_rapido || []).length} modelos disponibles`) : chip('mal', 'Ningún modelo disponible ahora');
  const dato = (t, v) => `<div style="min-width:120px"><div style="font-size:12px;opacity:.65">${e(t)}</div><div style="font-size:18px;font-weight:700;font-variant-numeric:tabular-nums">${v}</div></div>`;
  const usd = (n) => n == null ? '—' : 'USD ' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const p = g.pago || {};
  const nombresApp = { efectivo: 'Facturas efectivo', viaticos: 'Viáticos', facturas: 'Facturas de proveedores' };
  const bloqueGasto = !p.activo ? '' : (() => {
    const pct = Math.min(100, Number(p.porcentaje) || 0);
    const t = pct >= 100 ? 'mal' : pct >= 80 ? 'pausa' : 'ok';
    const txt = pct >= 100 ? 'Tope alcanzado: hasta el día 1 se lee con el respaldo gratuito y todo va a revisión' : pct >= 80 ? 'Cerca del tope' : 'Dentro del tope';
    const color = { ok: '#2e7d32', pausa: '#b3791f', mal: '#b3261e' }[t];
    return `<div style="${caja}">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between"><b style="font-size:15px">Gasto del mes en lectura paga</b>${chip(t, txt)}</div>
      <div style="height:8px;border-radius:99px;background:rgba(127,127,127,.18);margin:12px 0 4px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${color}"></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:22px;margin-top:10px">
        ${dato('Gastado este mes (todas las apps)', usd(p.gastado_usd))}${dato('Tope mensual', usd(p.tope_usd))}${dato('Usado', (Number(p.porcentaje) || 0).toLocaleString('es-AR') + ' %')}
        ${dato('Proyección a fin de mes', usd(p.proyeccion_usd))}${dato('Costo promedio por lectura', p.costo_promedio_usd == null ? '—' : 'USD ' + Number(p.costo_promedio_usd).toLocaleString('es-AR', { maximumFractionDigits: 4 }))}${dato('Esta app', usd(p.gasto_app_usd))}
      </div>
      ${(p.por_app || []).length ? `<p style="font-size:12.5px;opacity:.75;margin:10px 0 0">Por app: ${p.por_app.map(x => `${e(nombresApp[x.app] || x.app)} ${usd(x.usd)}`).join(' · ')}${(p.por_modelo || []).length ? ` — Por modelo: ${p.por_modelo.map(x => `${e(x.modelo)} ${usd(x.usd)}`).join(' · ')}` : ''}</p>` : ''}
      <p style="font-size:12px;opacity:.65;margin:8px 0 0">Mes calendario (se reinicia el día 1). Precios cargados al ${p.precios_al ? e(String(p.precios_al).split('-').reverse().join('/')) : '—'}: si Google o Anthropic los cambian, se actualizan en la tabla de precios. ${p.claude ? '' : 'Falta la clave de Claude. '}${p.gemini ? '' : 'Falta la clave paga de Gemini.'}</p>
    </div>`;
  })();
  return `${bloqueGasto}<div style="${caja}">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between"><b style="font-size:15px">Lectura automática${p.activo ? ' (pago)' : ' (Gemini)'}</b>${estadoGeneral}</div>
      <div style="display:flex;flex-wrap:wrap;gap:22px;margin-top:12px">
        ${dato('Llamadas a la IA hoy', g.hoy?.llamadas ?? 0)}${dato('Errores hoy', g.hoy?.errores ?? 0)}${dato('Tasa de error 24 h', (g.tasa_error_24h ?? 0).toLocaleString('es-AR') + ' %')}
        ${dato('Tokens hoy', Number(g.hoy?.tokens ?? 0).toLocaleString('es-AR'))}${extras.map(([t, v]) => dato(t, e(v))).join('')}
      </div>
      <p style="font-size:12.5px;opacity:.7;margin:10px 0 0">${p.activo ? 'Orden: Claude, después Gemini pago y, si los dos fallan, el respaldo gratuito de Cloudflare.' : `La cuota gratuita se renueva todos los días a las ${e(g.reinicio_cuota_ar || '—')} (hora argentina). Lista de modelos actualizada ${g.modelos_at ? fecha(g.modelos_at).replace(/\.$/, '') : '—'}.`}${g.version ? ` Servicio v${e(g.version)}.` : ''}</p>
      ${g.modelos_error ? `<p style="font-size:13px;margin:8px 0 0">${chip('mal', 'Aviso')} ${e(g.modelos_error)}</p>` : ''}
    </div>
    <div style="${caja}"><b>Modelos en uso, en el orden en que se prueban</b>
      <div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13.5px"><thead><tr><th style="${th}">Modelo</th><th style="${th}">Familia</th><th style="${th}">Estado</th><th style="${th};text-align:right">Llamadas hoy</th><th style="${th};text-align:right">Errores hoy</th></tr></thead>
      <tbody>${filas(g.cadena_rapido) || `<tr><td colspan="5" style="${td}">Sin modelos.</td></tr>`}</tbody></table></div>
      <p style="font-size:12px;opacity:.65;margin:8px 0 0">Cada reintento cuenta como una llamada.${(g.cadena_rapido || []).some(m => m.limite_dia) ? ' El número después de la barra es el límite diario de Google: lo informa recién cuando se alcanza por primera vez.' : ''}</p></div>
    <div style="${caja}"><b>Últimos errores</b>
      ${(g.ultimos_errores || []).length ? `<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th style="${th}">Fecha</th><th style="${th}">Archivo</th><th style="${th}">Modelo</th><th style="${th}">Qué pasó</th></tr></thead><tbody>
        ${g.ultimos_errores.map(x => `<tr><td style="${td};white-space:nowrap">${fecha(x.fecha)}</td><td style="${td}">${e(x.archivo || '—')}</td><td style="${td};font-family:ui-monospace,monospace;font-size:12px;white-space:nowrap">${e(x.modelo || '—')}${x.http ? `<div style="opacity:.6">HTTP ${x.http}</div>` : ''}</td>
          <td style="${td}"><b>${e(SG_CATEGORIAS[x.categoria] || x.categoria)}</b><div style="opacity:.8">${e(x.mensaje || '')}</div></td></tr>`).join('')}
      </tbody></table></div>` : '<p style="margin:6px 0 0;opacity:.7">Sin errores registrados.</p>'}</div>`;
}

async function adminSalud(el) {
  const s = await api('/api/salud');
  const u = s.shares_uso_hora || {}, d = s.shares_uso_dia || {};
  const arcaOn = s.arca_cert && s.arca_modo !== 'off';
  const probar = (k) => `<button class="btn btn-chico" data-probar="${k}">Probar</button>`;
  el.innerHTML = saludHtml([
    { titulo: 'Conexiones', filas: [
      { ok: s.shares && !s.shares_pausa_hasta, t: 'Shares', det: `Última hora: ${u.llamadas ?? 0} consultas${u.frenadas ? ` · ${u.frenadas} frenadas` : ''} · últimas 24 h: ${d.llamadas ?? 0}`, accion: probar('shares'), err: s.shares_pausa_hasta ? `En pausa hasta las ${esc(s.shares_pausa_hasta)}: Shares pidió bajar el ritmo` : '' },
      { ok: s.apps_script, t: 'Gmail y Drive', det: 'Recepción de facturas por mail y guardado de los PDF', accion: probar('apps-script') },
      { ok: s.lector && !!s.lector_ultimo, t: 'Lector automático', det: `Último contacto ${s.lector_ultimo ? fmtFH(s.lector_ultimo) : 'nunca'} · ${s.cola_lectura?.pendientes || 0} por leer` },
      { ok: s.gemini && !s.gemini_pausa_hasta, t: 'Lectura con IA', det: `${s.gemini ? 'Conectada' : 'Sin conectar'} · gasto y modelos en la pestaña IA`, accion: '<button class="btn btn-chico" data-ir-ia>Ver IA</button>', err: s.gemini_pausa_hasta ? `En pausa hasta las ${esc(s.gemini_pausa_hasta)}` : '' },
      { ok: arcaOn, txtNo: 'Apagado', t: 'ARCA', det: arcaOn ? `Constatación de CAE ${s.arca_modo === 'produccion' ? 'en producción' : esc(s.arca_modo)}` : 'No se constata el CAE', accion: arcaOn ? probar('arca') : '' },
    ] },
    { titulo: 'Datos', filas: [
      { ok: s.empresas > 0, t: 'Sociedad de Argentina', det: s.empresas ? 'CUIT que reciben las facturas cargado' : 'Falta cargar el CUIT que reciben las facturas' },
      { ok: s.cuentas > 0, t: 'Plan de cuentas', det: `${s.cuentas} cuentas` },
      { ok: s.proveedores > 0, t: 'Proveedores', det: `${s.proveedores} en el maestro · ${s.proveedores_configurados} con lectura automática configurada` },
    ] },
  ], `Versión ${esc(s.version)}`);
  $$('[data-probar]', el).forEach(b => b.onclick = () => conBoton(b, async () => { const r = await api('/api/probar/' + b.dataset.probar, { method: 'POST' }); toast(r.mensaje); }));
  $$('[data-ir-ia]', el).forEach(b => b.onclick = () => $('#atabs button[data-t="3"]')?.click());
}

async function adminEmpresas(el) {
  const r = await api('/api/empresas');
  el.innerHTML = `<p class="muted">CUIT de las sociedades del grupo a cuyo nombre deben emitirse las facturas (control “Destinatario”).</p>
    <table><tbody>${r.empresas.map(e => `<tr><td class="mono">${fmtCuit(e.cuit)}</td><td>${esc(e.razon_social)}</td><td><button class="btn btn-chico btn-rojo" data-del="${e.cuit}">Quitar</button></td></tr>`).join('') || '<tr><td class="muted">Sin empresas cargadas.</td></tr>'}</tbody></table>
    <form id="f-emp" class="fila" style="margin-top:16px;align-items:end"><div class="campo"><label>CUIT</label><input name="cuit" class="mono" required></div><div class="campo"><label>Razón social</label><input name="razon_social" required></div><div class="campo"><button class="btn btn-negro" type="submit">Agregar</button></div></form>`;
  $('#f-emp', el).onsubmit = (e) => { e.preventDefault(); conBoton($('button', e.target), async () => { await api('/api/empresas', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); adminEmpresas(el); }); };
  $$('[data-del]', el).forEach(b => b.onclick = async () => await confirmar('¿Quitar esta empresa?') && conBoton(b, async () => { await api('/api/empresas/' + b.dataset.del, { method: 'DELETE' }); adminEmpresas(el); }));
}

async function adminCuentas(el) {
  const r = await api('/api/cuentas?todas=1');
  el.innerHTML = `<div class="acciones" style="margin-bottom:12px"><button class="btn btn-negro" id="b-sync">Sincronizar desde Shares</button><button class="btn" id="b-imp">Importar Excel</button><input id="q" placeholder="Filtrar…" style="max-width:240px"></div>
    <p class="small muted">${r.cuentas.length} cuentas. Las tildadas aparecen en el selector de imputación y se le pasan a la IA para sugerir.</p>
    <div class="tabla-wrap" style="max-height:60vh"><table><thead><tr><th>Usar</th><th>Código</th><th>Denominación</th><th>Origen</th></tr></thead><tbody id="tbc">
    ${r.cuentas.map(c => `<tr data-txt="${esc((c.codigo_concepto + ' ' + c.denominacion).toLowerCase())}"><td><input type="checkbox" data-cta="${c.codigo_concepto}" ${c.usable_gasto ? 'checked' : ''}></td><td class="mono">${c.codigo_concepto}</td><td>${esc(c.denominacion)}</td><td class="small muted">${esc(c.origen)}</td></tr>`).join('')}</tbody></table></div>`;
  $('#q', el).oninput = (e) => { const q = e.target.value.toLowerCase(); $$('#tbc tr', el).forEach(tr => tr.classList.toggle('hidden', !tr.dataset.txt.includes(q))); };
  $$('[data-cta]', el).forEach(c => c.onchange = () => api('/api/cuentas/' + c.dataset.cta, { method: 'PUT', body: { usable_gasto: c.checked } }).then(() => { S.cuentas = null; }).catch(e => toast(e.message, true)));
  $('#b-sync', el).onclick = () => conBoton($('#b-sync', el), async () => { const x = await api('/api/cuentas/sincronizar', { method: 'POST' }); toast(`${x.cantidad} cuentas sincronizadas`); S.cuentas = null; adminCuentas(el); });
  $('#b-imp', el).onclick = () => modalImportar('cuentas', () => adminCuentas(el));
}

// ---------------------------------------------------------------------------
//  Configuración (admin): en criollo, con interruptores y campos simples.
//  Lo técnico (mapeos de Shares en JSON) queda abajo, en "Avanzado".
// ---------------------------------------------------------------------------
const DIAS_SEMANA = [['1', 'Lun'], ['2', 'Mar'], ['3', 'Mié'], ['4', 'Jue'], ['5', 'Vie'], ['6', 'Sáb'], ['0', 'Dom']];
const CFG_UI = [
  { t: 'Envío a Shares', ico: 'send', items: [
    { k: 'shares_envio_habilitado', tipo: 'switch', t: 'Enviar facturas a Shares', d: 'Desactivado (modo prueba): el sistema lee y controla los comprobantes, pero no los registra en Shares.',
      si: 'Activado: “Enviar a Shares” carga los comprobantes de verdad', no: 'Apagado: modo prueba',
      confirmarSi: '¿Habilitar el envío real a Shares?\n\nDesde ahora “Enviar a Shares” carga los comprobantes en Shares.', confirmarNo: '¿Desactivar el envío a Shares? No se podrán registrar comprobantes hasta que se vuelva a activar.' },
  ] },
  { t: 'Controles de cada factura', ico: 'shield', items: [
    { k: 'arca_bloqueante', tipo: 'switch', t: 'Exigir la constatación de ARCA', d: 'Si ARCA está conectado y no se pudo constatar el comprobante, la factura queda para revisar.' },
    { k: 'ia_imputacion_requiere_ok', tipo: 'switch', t: 'Revisar las cuentas que sugiere la IA', d: 'Cuando la cuenta contable la sugiere Gemini, una persona la confirma antes de enviarla.' },
    { k: 'tolerancia_total', tipo: 'numero', t: 'Diferencia aceptada en el total', d: 'Si neto + IVA + percepciones no da el total por más que esto, la factura va a revisión.', pre: '$', step: 0.01 },
    { k: 'dias_antiguedad_aviso', tipo: 'numero', t: 'Aviso por factura vieja', d: 'Las facturas emitidas hace más días que esto muestran un aviso.', suf: 'días', step: 1 },
    { k: 'fecha_contable', tipo: 'opciones', t: 'Fecha contable en Shares', d: 'Con qué fecha se registra el comprobante.', ops: [['emision', 'Emisión'], ['recepcion', 'Recepción']] },
  ] },
  { t: 'Pagos', ico: 'coin', items: [
    { k: 'dia_pago', tipo: 'dia', t: 'Día fijo de pago', d: 'Cada propuesta nueva sugiere la próxima fecha. También puede modificarse desde Propuestas de pago → Ajustes.' },
    { k: 'director_whatsapp', tipo: 'tel', t: 'WhatsApp del Director', d: 'Para el botón “Avisar por WhatsApp”. Con código de país y área, sin 0 ni 15 (ej. 54 9 223 512 3456).' },
  ] },
  { t: 'Inteligencia artificial', ico: 'sparkle', items: [
    { k: 'max_cuentas_prompt', tipo: 'numero', t: 'Cuentas que se le muestran a la IA', d: 'Para sugerir la cuenta de un proveedor nuevo. Más cuentas implican más opciones, pero una lectura más lenta.', suf: 'cuentas', step: 10 },
  ] },
];
async function adminConfig(el) {
  const r = await api('/api/config');
  const cfg = r.config, def = r.defaults;
  const igual = (k) => JSON.stringify(cfg[k]) === JSON.stringify(def[k]);
  const guardar = async (k, valor, { silencio = false } = {}) => {
    const x = await api('/api/config', { method: 'PUT', body: { clave: k, valor } });
    Object.assign(cfg, x.config);
    if (!silencio) toast(valor === null ? 'Volvió al valor original' : 'Guardado');
    return x;
  };
  const control = (it) => {
    const v = cfg[it.k];
    if (it.tipo === 'switch') return `<label class="switch"><input type="checkbox" data-sw="${it.k}" ${v ? 'checked' : ''} aria-label="${esc(it.t)}"><span></span></label><span class="sw-txt" data-swtxt="${it.k}">${esc(v ? (it.si || 'Activado') : (it.no || 'Apagado'))}</span>`;
    if (it.tipo === 'numero') return `${it.pre ? `<span class="muted">${it.pre}</span>` : ''}<input type="number" data-num="${it.k}" value="${esc(v)}" min="0" step="${it.step || 1}" inputmode="decimal">${it.suf ? `<span class="muted">${it.suf}</span>` : ''}`;
    if (it.tipo === 'opciones') return `<div class="seg" data-op="${it.k}">${it.ops.map(([val, txt]) => `<button type="button" data-v="${val}" class="${v === val ? 'on' : ''}">${txt}</button>`).join('')}</div>`;
    if (it.tipo === 'dia') return `<div class="seg" data-op="${it.k}" data-numerico="1">${DIAS_SEMANA.map(([val, txt]) => `<button type="button" data-v="${val}" class="${String(v) === val ? 'on' : ''}">${txt}</button>`).join('')}</div>`;
    if (it.tipo === 'tel') return `<span class="muted">${ICO.phone}</span><input data-tel="${it.k}" value="${esc(v || '')}" placeholder="5492235123456" inputmode="tel" style="width:190px"><button class="btn btn-chico" data-tel-ok="${it.k}">Guardar</button>`;
    return '';
  };
  const fila = (it) => `<div class="cfg-row" data-fila="${it.k}"><div><div class="t">${esc(it.t)} ${igual(it.k) || it.tipo === 'switch' ? '' : `<button class="btn-link small" data-reset="${it.k}">volver al original</button>`}</div><div class="d">${esc(it.d)}</div></div>
    <div class="cfg-ctrl">${control(it)}</div></div>`;
  el.innerHTML = `${CFG_UI.map(sec => `<section class="cfg-sec"><h3 class="cfg-h">${ICO[sec.ico]}${esc(sec.t)}</h3><div class="panel">${sec.items.map(fila).join('')}</div></section>`).join('')}
    <p class="small muted" style="margin-top:14px">Los cambios se guardan automáticamente y quedan registrados en Auditoría. Los mapeos técnicos de Shares (tipos de comprobante, condición IVA y percepciones) no se modifican desde esta pantalla: requieren una nueva versión de la aplicación. Para aplicarlos a facturas que ya están en revisión, usá “Revalidar todas” en Para revisar.</p>`;
  const recargar = () => adminConfig(el);

  $$('[data-sw]', el).forEach(c => c.onchange = async () => {
    const it = CFG_UI.flatMap(x => x.items).find(x => x.k === c.dataset.sw);
    const msg = c.checked ? it.confirmarSi : it.confirmarNo;
    if (msg && !await confirmar(msg)) { c.checked = !c.checked; return; }
    try { await guardar(it.k, c.checked); $(`[data-swtxt="${it.k}"]`, el).textContent = c.checked ? (it.si || 'Activado') : (it.no || 'Apagado'); }
    catch (e) { c.checked = !c.checked; toast(e.message, true); }
  });
  $$('[data-num]', el).forEach(i => i.onchange = async () => {
    try { await guardar(i.dataset.num, Number(String(i.value).replace(',', '.'))); }
    catch (e) { i.value = cfg[i.dataset.num]; toast(e.message, true); }
  });
  $$('[data-op]', el).forEach(g => $$('button', g).forEach(b => b.onclick = async () => {
    const val = g.dataset.numerico ? Number(b.dataset.v) : b.dataset.v;
    try { await guardar(g.dataset.op, val); $$('button', g).forEach(x => x.classList.toggle('on', x === b)); }
    catch (e) { toast(e.message, true); }
  }));
  $$('[data-tel-ok]', el).forEach(b => b.onclick = () => conBoton(b, async () => { const i = $(`[data-tel="${b.dataset.telOk}"]`, el); const x = await guardar(b.dataset.telOk, i.value); i.value = x.config[b.dataset.telOk] || ''; }));
  $$('[data-reset]', el).forEach(b => b.onclick = async () => await confirmar('¿Volver al valor original?') && conBoton(b, async () => { await guardar(b.dataset.reset, null); recargar(); }));
}

// ---- Pagos → Ajustes (Pili): aviso al Director, día de pago y categoría de cada cuenta ----
async function vistaAjustesPagos(el) {
  if (!puede('aprobador')) throw new Error('Necesitás rol aprobador.');
  const c = await api('/api/pagos/config');
  el.innerHTML = `<div class="encabezado"><div><div class="acciones" style="margin-bottom:6px"><a class="btn btn-ghost btn-chico" href="#/propuestas">${ICO.back}Propuestas</a></div>
      <h1>Ajustes de pagos</h1><p>A quién se avisa, qué día se paga y cómo se agrupa cada cuenta en la aprobación del Director.</p></div></div>
    <section class="cfg-sec"><h3 class="cfg-h">${ICO.chat}Aviso al Director</h3><div class="panel">
      <div class="cfg-row"><div><div class="t">WhatsApp del Director</div><div class="d">El botón “Avisar por WhatsApp” abre el chat con el Director y un mensaje predefinido (sin importes, solo con el enlace). Con código de país y área, sin 0 ni 15.</div></div>
        <div class="cfg-ctrl"><span class="muted">${ICO.phone}</span><input id="aj-wsp" value="${esc(c.director_whatsapp || '')}" placeholder="5492235123456" inputmode="tel" style="width:190px"><button class="btn btn-chico btn-negro" id="aj-wsp-ok">Guardar</button></div></div>
      <div class="cfg-row"><div><div class="t">Aviso por correo</div><div class="d">Al enviar una propuesta, el Director recibe un correo con el enlace (sin importes). Este botón envía un correo de prueba a tu casilla para verificar el funcionamiento.</div><div class="d" id="aj-mail-res"></div></div>
        <div class="cfg-ctrl"><button class="btn btn-chico" id="aj-mail">${ICO.send}Enviar correo de prueba</button></div></div>
      <div class="cfg-row"><div><div class="t">Día fijo de pago · ${esc(esExt() ? (socActual()?.nombre || S.soc) : 'Argentina')}</div><div class="d">Cada sociedad tiene el suyo (cambiá la sociedad arriba para ver las otras). Las propuestas arrancan con la fecha del día y ofrecen este día fijo como opción.</div></div>
        <div class="cfg-ctrl"><div class="seg" id="aj-dia">${DIAS_SEMANA.map(([v, t]) => `<button type="button" data-v="${v}" class="${String(c.dia_pago) === v ? 'on' : ''}">${t}</button>`).join('')}</div></div></div>
      ${puede('admin') ? `<div class="cfg-row"><div><div class="t">Copia del aviso a Tesorería</div><div class="d">Cuando el Director aprueba pagos de una sociedad de afuera, a Tesorería le llega “Pagos para realizar”. Estas personas reciben una copia y ven los pagos en “Pagos de Tesorería” (solo para mirar). Mails separados por coma.</div></div>
        <div class="cfg-ctrl"><input id="aj-cc" value="${esc(c.copia_pagos_aprobados || '')}" placeholder="nombre@luccianos.com.ar" inputmode="email" autocomplete="off" style="width:min(280px,100%)"><button class="btn btn-chico btn-negro" id="aj-cc-ok">Guardar</button></div></div>` : ''}
      ${puede('admin') && esExt() ? `<div class="cfg-row"><div><div class="t">Avisos de la sociedad · ${esc(socActual()?.nombre || S.soc)}</div><div class="d">Casilla que recibe “Pagos realizados” (con los comprobantes) y el resultado de cada propuesta, sin importar quién la haya armado. Correos separados por coma. Si se deja vacío, vuelve a la casilla del país.</div></div>
        <div class="cfg-ctrl"><input id="aj-av" value="${esc(c.avisos || '')}" placeholder="administracion@luccianos.com" inputmode="email" autocomplete="off" style="width:min(280px,100%)"><button class="btn btn-chico btn-negro" id="aj-av-ok">Guardar</button></div></div>` : ''}
      ${puede('admin') && /^ITA/.test(S.soc || '') ? `<div class="cfg-row"><div><div class="t">Copia de los comprobantes de pago · ${esc(socActual()?.nombre || S.soc)}</div><div class="d">Cuando Tesorería marca pagos con comprobante, el encargado del local recibe una copia del correo con los comprobantes adjuntos (en italiano y sin acceso a la app), para enviarlos a los proveedores. Correos separados por coma.</div></div>
        <div class="cfg-ctrl"><input id="aj-cp" value="${esc(c.copia_comprobantes || '')}" placeholder="encargado@luccianos.it" inputmode="email" autocomplete="off" style="width:min(280px,100%)"><button class="btn btn-chico btn-negro" id="aj-cp-ok">Guardar</button></div></div>` : ''}
    </div></section>
    <section class="cfg-sec"><h3 class="cfg-h">${ICO.chart}Gastos, Inversión o Materia prima</h3><div class="panel panel-pad" id="aj-cat"><span class="cargando"></span></div></section>`;
  $('#aj-mail').onclick = () => conBoton($('#aj-mail'), async () => {
    const r = await api('/api/pagos/probar-mail', { method: 'POST', body: { app_url: appUrl() } });
    const dirs = (r.directores || []).map(d => `${esc(d.nombre)} (${esc(d.email)})`).join(', ');
    $('#aj-mail-res').innerHTML = r.ok
      ? `<span class="txt-ok">${ICO.check} Correo enviado a ${esc(r.para)}. Verificá tu bandeja de entrada (y la carpeta de spam).</span> Los avisos van a: <b>${dirs || 'ningún Director activo'}</b>.`
      : `<span class="txt-neg">No se pudo enviar el correo: ${esc(r.error || 'error desconocido')}</span>`;
  });
  if ($('#aj-cp-ok')) $('#aj-cp-ok').onclick = () => conBoton($('#aj-cp-ok'), async () => { const x = await api('/api/pagos/config', { method: 'PUT', body: { copia_comprobantes: $('#aj-cp').value } }); $('#aj-cp').value = x.copia_comprobantes || ''; toast('Guardado'); });
  if ($('#aj-av-ok')) $('#aj-av-ok').onclick = () => conBoton($('#aj-av-ok'), async () => { const x = await api('/api/pagos/config', { method: 'PUT', body: { avisos: $('#aj-av').value } }); $('#aj-av').value = x.avisos || ''; toast('Guardado'); });
  if ($('#aj-cc-ok')) $('#aj-cc-ok').onclick = () => conBoton($('#aj-cc-ok'), async () => { const x = await api('/api/pagos/config', { method: 'PUT', body: { copia_pagos_aprobados: $('#aj-cc').value } }); $('#aj-cc').value = x.copia_pagos_aprobados || ''; toast('Guardado'); });
  $('#aj-wsp-ok').onclick = () => conBoton($('#aj-wsp-ok'), async () => { const x = await api('/api/pagos/config', { method: 'PUT', body: { director_whatsapp: $('#aj-wsp').value } }); $('#aj-wsp').value = x.director_whatsapp || ''; toast('Guardado'); });
  $$('#aj-dia button').forEach(b => b.onclick = async () => {
    try { await api('/api/pagos/config', { method: 'PUT', body: { dia_pago: Number(b.dataset.v) } }); $$('#aj-dia button').forEach(x => x.classList.toggle('on', x === b)); toast('Guardado'); }
    catch (e) { toast(e.message, true); }
  });
  await adminCategorias($('#aj-cat'));
}

async function adminAuditoria(el) {
  const r = await api('/api/auditoria');
  el.innerHTML = `<div class="tabla-wrap" style="max-height:65vh"><table><thead><tr><th>Cuándo</th><th>Quién</th><th>Entidad</th><th>Acción</th><th>Campo</th><th>Antes → Después</th></tr></thead><tbody>
    ${r.auditoria.map(a => `<tr><td class="small mono">${fmtFH(a.ts)}</td><td class="small">${esc(persona(a.usuario))}</td><td class="small">${a.entidad === 'factura' ? `<a href="#/factura/${esc(a.entidad_id)}">factura #${esc(a.entidad_id)}</a>` : esc([a.entidad, a.entidad_id].filter(x => x != null && x !== '').join(' ') || '—')}</td><td class="small">${esc(a.accion)}</td><td class="small mono">${esc(a.campo || '')}</td><td class="small mono">${esc(String(a.valor_anterior ?? '').slice(0, 80))} → ${esc(String(a.valor_nuevo ?? '').slice(0, 80))}</td></tr>`).join('')}
  </tbody></table></div>`;
}

// ---------------------------------------------------------------------------
//  Mi cuenta
// ---------------------------------------------------------------------------
async function vistaMiCuenta(el) {
  const inst = typeof bloqueInstalar === 'function' ? bloqueInstalar() : '';
  el.innerHTML = `<div class="encabezado"><div><h1>Mi cuenta</h1><p>${esc(persona(S.user.email))} · ${esc(S.user.email)} · rol ${esc(S.user.rol)}</p></div></div>
    ${inst}
    <div class="panel panel-pad" style="max-width:560px"><h2 style="margin-bottom:12px">Usuario y contraseña</h2>
      <p class="muted">Usás el mismo usuario en todas las herramientas de Lucciano's. La contraseña y los permisos se manejan desde el portal.</p>
      <a class="btn btn-negro" href="${PORTAL}" style="text-decoration:none">Ir al portal</a></div>`;
  if (typeof montarInstalar === 'function') montarInstalar(el);
}

// ---------------------------------------------------------------------------
//  Gráficos simples (una sola serie, color de acento, tooltip al pasar el mouse)
// ---------------------------------------------------------------------------
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fmtMes = (ym, largo = false) => { const [y, m] = String(ym).split('-').map(Number); return largo ? `${MESES[m - 1]} ${y}` : `${MESES[m - 1]} ${String(y).slice(2)}`; };
function ultimosMeses(n, hasta = new Date().toISOString().slice(0, 7)) {
  const [y, m] = hasta.split('-').map(Number), out = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(y, m - 1 - i, 1)); out.push(d.toISOString().slice(0, 7)); }
  return out;
}
// datos: [{ et, v, sub?, act? }]
function barras(datos, { alto = 150, fmt = $$corto } = {}) {
  const max = Math.max(1, ...datos.map(x => Math.abs(x.v)));
  return `<div class="barras" style="--alto:${alto}px" role="img" aria-label="Gráfico de barras">${datos.map(x => `<div class="barra ${x.act ? 'act' : ''}" tabindex="0">
    <span class="tip"><b>${esc(fmt(x.v))}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>
    <i style="height:${x.v ? Math.max(2, Math.round(100 * Math.abs(x.v) / max)) : 0}%"></i><span class="et">${esc(x.et)}</span></div>`).join('')}</div>`;
}
// filas: [{ t, d?, v, href?, extra? }] → ranking con barrita
function ranking(filas, { fmt = $$m, total = null, limite = 12 } = {}) {
  if (!filas.length) return '<div class="vacio">Sin datos para el período.</div>';
  const max = Math.max(1, ...filas.map(x => Math.abs(x.v)));
  const ver = filas.slice(0, limite), resto = filas.slice(limite);
  const otros = resto.reduce((a, x) => a + x.v, 0);
  const fila = (x, i) => `<li ${x.href ? `data-href="${esc(x.href)}" tabindex="0"` : ''}><span class="pos">${i + 1}</span>
    <div style="min-width:0"><div class="t">${esc(x.t)}</div>${x.d ? `<div class="d">${esc(x.d)}</div>` : ''}<div class="barrita"><i style="width:${Math.round(100 * Math.abs(x.v) / max)}%;background:var(--accent)"></i></div></div>
    <div class="r"><b>${esc(fmt(x.v))}</b>${total ? `<small>${(100 * x.v / total).toFixed(1).replace('.', ',')}%</small>` : ''}${x.extra ? `<small>${esc(x.extra)}</small>` : ''}</div></li>`;
  return `<ul class="ranking">${ver.map(fila).join('')}${resto.length ? `<li class="otros"><span class="pos">+</span><div><div class="t">Otros ${resto.length}</div></div><div class="r"><b>${esc(fmt(otros))}</b>${total ? `<small>${(100 * otros / total).toFixed(1).replace('.', ',')}%</small>` : ''}</div></li>` : ''}</ul>`;
}
function conectarRanking(el) { $$('.ranking li[data-href]', el).forEach(li => li.onclick = li.onkeydown = (e) => { if (e.type === 'keydown' && e.key !== 'Enter') return; location.hash = li.dataset.href; }); }
async function copiar(txt) { try { await navigator.clipboard.writeText(txt); toast('Copiado: ' + txt); } catch { toast('No se pudo copiar', true); } }

// ---------------------------------------------------------------------------
//  Ficha del proveedor
// ---------------------------------------------------------------------------
const COND_IVA = { 73: 'Resp. inscripto', 77: 'Monotributo', 67: 'Consumidor final', 78: 'Resp. no inscripto', 69: 'Exento', 65: 'No responsable', 84: 'No categorizado' };
async function pintarSaldoShares(cuit, fresco = false) {
  const k = $('#kp-saldo'); if (!k) return;
  try {
    const x = await api(`/api/proveedores/${cuit}/saldo${fresco ? '?fresco=1' : ''}`);
    const s0 = (x.saldos || []).filter(s => s.saldo != null);
    const tot = s0.reduce((a, s) => a + s.saldo, 0);
    const err = (x.saldos || []).find(s => s.error);
    const noExiste = (x.saldos || []).length && (x.saldos || []).every(s => s.existe === false);
    if (!$('#kp-saldo')) return;
    k.innerHTML = `<div class="et">Saldo en Shares</div><div class="val ${tot > 0.01 ? 'txt-neg' : ''}">${noExiste ? '—' : $$corto(tot)}</div>
      <div class="sub">${noExiste ? 'no está dado de alta en Shares' : err ? esc(err.error) : tot > 0.01 ? 'saldo a pagar · cuenta corriente' : 'sin deuda'}${s0.length > 1 ? '<br>' + s0.map(s => `${esc(s.empresa)}: ${$$m(s.saldo)}`).join(' · ') : ''}
      <br><button class="btn-link" id="b-saldo-r">actualizar</button></div>`;
    $('#b-saldo-r').onclick = () => { k.querySelector('.val').innerHTML = '<span class="cargando"></span>'; pintarSaldoShares(cuit, true); };
  } catch (e) { if ($('#kp-saldo')) k.innerHTML = `<div class="et">Saldo en Shares</div><div class="val">—</div><div class="sub">${esc(e.message)}</div>`; }
}

async function vistaFicha(el, cuit) {
  await cuentas().catch(() => null);
  const x = await api('/api/proveedores/' + cuit);
  const p = x.proveedor;
  const facts = x.facturas || [];
  if (!p && !facts.length) { el.innerHTML = `<div class="panel panel-pad"><h2>No encontré el proveedor ${fmtCuit(cuit)}</h2><p class="muted">No está en el maestro ni tiene facturas.</p><a class="btn" href="#/proveedores">${ICO.back}Volver</a></div>`; return; }
  const nombre = p?.razon_social || facts[0]?.razon_social_emisor || fmtCuit(cuit);
  const porMes = Object.fromEntries((x.mensual || []).map(r => [r.mes, r]));
  const meses = ultimosMeses(12);
  const tot12 = meses.reduce((a, m) => a + (porMes[m]?.total || 0), 0);
  const n12 = meses.reduce((a, m) => a + (porMes[m]?.n || 0), 0);
  const conCompras = meses.filter(m => porMes[m]?.total).length;
  const pl = (x.plantillas || []).find(q => q.estado === 'activa');
  const sh = x.shares || [];
  const cuentasSh = {};
  sh.forEach(h => (h.items || []).filter(i => i[0] === 2 || i[0] === 3).forEach(i => { cuentasSh[i[1]] = (cuentasSh[i[1]] || 0) + 1; }));
  const ultima = facts[0];
  guardarCola(facts.map(f => f.id));
  el.innerHTML = `
    <div class="encabezado">
      <div class="ficha-prov">${cuad(nombre).replace('class="cuad"', 'class="cuad grande"')}<div><h1>${esc(nombre)}</h1>
        <p><span class="mono">${fmtCuit(cuit)}</span> · ${esc(COND_IVA[p?.condicion_iva] || 'Cond. IVA sin cargar')}${p?.codigo_shares ? ` · Cód. Shares <span class="mono">${esc(p.codigo_shares)}</span>` : ''}${p && !p.activo ? ' · <span class="badge b-aviso">inactivo</span>' : ''}</p></div></div>
      <div class="acciones"><a class="btn btn-ghost" href="#/proveedores">${ICO.back}Proveedores</a>${p && puede('aprobador') ? `<button class="btn" id="b-editar">${ICO.gear}Editar</button>` : ''}</div>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="et">Comprado en 12 meses</div><div class="val">${$$corto(tot12)}</div><div class="sub">${plu(n12, 'comprobante', 'comprobantes')} · con IVA</div></div>
      <div class="kpi"><div class="et">Promedio mensual</div><div class="val">${$$corto(conCompras ? tot12 / conCompras : 0)}</div><div class="sub">en los ${conCompras} meses con compras</div></div>
      <div class="kpi"><div class="et">Última factura</div><div class="val">${ultima ? fmtF(ultima.fecha_emision) : '—'}</div><div class="sub">${ultima ? $$m(ultima.total) + ' · ' + esc(ESTADOS[ultima.estado] || ultima.estado) : 'sin facturas en la app'}</div></div>
      <div class="kpi"><div class="et">Lectura</div><div class="val">${pl ? 'Sola' : 'Manual'}</div><div class="sub">${pl ? `configuración v${esc(pl.version)} · ${esc(pl.usos || 0)} usos` : 'se configura al confirmar su primera factura'}</div></div>
      ${puede('aprobador') ? '<div class="kpi" id="kp-saldo"><div class="et">Saldo en Shares</div><div class="val"><span class="cargando"></span></div><div class="sub">cuenta corriente</div></div>' : ''}
    </div>
    <div class="dos">
      <div class="panel"><div class="panel-titulo"><h2>Compras por mes</h2><span class="ayuda">facturas en la app · con IVA · NC restan</span></div>
        <div class="panel-pad">${tot12 ? barras(meses.map(m => ({ et: fmtMes(m), v: porMes[m]?.total || 0, sub: `${plu(porMes[m]?.n || 0, 'comprobante', 'comprobantes')} · ${fmtMes(m, true)}`, act: m === meses[11] }))) : '<div class="vacio">Sin compras en los últimos 12 meses.</div>'}</div></div>
      <div class="panel"><div class="panel-titulo"><h2>Cómo se carga</h2></div>
        <dl class="kv panel-pad">
          <dt>Cuenta habitual</dt><dd>${p?.cuenta_default ? `${esc(p.cuenta_default)} · ${esc(nombreCuenta(p.cuenta_default))}` : '—'}</dd>
          <dt>CBU</dt><dd>${p?.cbu ? `${esc(p.cbu)} <button class="btn-link" data-copiar="${esc(p.cbu)}">copiar</button>` : '—'}</dd>
          ${p?.alias_cbu ? `<dt>Alias</dt><dd>${esc(p.alias_cbu)}</dd>` : ''}
          ${p?.dias_pago ? `<dt>Plazo de pago</dt><dd>${esc(p.dias_pago)} días</dd>` : ''}
          <dt>Reglas</dt><dd>${(x.reglas || []).length ? x.reglas.map(r => `${esc(r.codigo_concepto)}${r.palabra_clave ? ` si dice “${esc(r.palabra_clave)}”` : ' siempre'}`).join('<br>') : 'ninguna'}</dd>
          ${Object.keys(cuentasSh).length ? `<dt>En Shares usa</dt><dd>${Object.entries(cuentasSh).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, n]) => `${esc(c)} · ${esc(nombreCuenta(c) || '')} <span class="muted">(${n} de ${sh.length})</span>`).join('<br>')}</dd>` : ''}
          ${p?.notas ? `<dt>Notas</dt><dd style="font-family:var(--sans)">${esc(p.notas)}</dd>` : ''}
        </dl></div>
    </div>
    <div class="panel" style="margin-top:16px"><div class="panel-titulo"><h2>Facturas en la app</h2><span class="ayuda">${facts.length} ${facts.length === 100 ? '(las últimas 100)' : ''}</span></div>
      <div class="tabla-wrap"><table><thead>${encabezadoFacturas()}</thead><tbody id="tb">${filasFacturas(facts)}</tbody></table></div></div>
    ${sh.length ? `<div class="panel"><div class="panel-titulo"><h2>Últimas cargadas en Shares</h2><span class="ayuda">de la última consulta a Shares (incluye cargas manuales)</span></div>
      <div class="tabla-wrap"><table><thead><tr><th>Fecha</th><th>Comprobante</th><th>Nro. registro</th><th>Cuentas</th><th class="num">Total</th></tr></thead><tbody>
      ${sh.map(h => `<tr><td class="mono">${esc(fmtF(h.fecha))}</td><td class="mono">${h.pv != null && h.nro != null ? `${esc(h.tipo || '')} ${String(h.pv).padStart(5, '0')}-${String(h.nro).padStart(8, '0')}` : '—'}</td><td class="mono">${esc(h.nro_reg ?? '—')}</td>
        <td class="small">${[...new Set((h.items || []).filter(i => i[0] === 2 || i[0] === 3).map(i => i[1]))].map(c => `<span class="mono">${esc(c)}</span> ${esc(nombreCuenta(c) || '')}`).join('<br>') || '—'}</td><td class="num">${$$m(h.total)}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}`;
  $$('#tb tr[data-id]', el).forEach(tr => tr.onclick = () => { location.hash = '#/factura/' + tr.dataset.id; });
  $$('[data-copiar]', el).forEach(b => b.onclick = () => copiar(b.dataset.copiar));
  pintarSaldoShares(cuit);
  const be = $('#b-editar');
  if (be) be.onclick = () => modalProveedor(p, false, () => router(), x);
}

// ---------------------------------------------------------------------------
//  Agenda de pagos
// ---------------------------------------------------------------------------
const isoMas = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); return d.toLocaleDateString('sv-SE'); };
function lunesDe(iso) { const d = new Date(iso + 'T12:00:00'); const dia = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dia); return d.toLocaleDateString('sv-SE'); }
async function vistaPagos(el) {
  // Períodos por fecha de vencimiento. "Vencidas" trae todo lo vencido (sin límite hacia atrás).
  const hoy0 = isoMas(0);
  const domingo = (() => { const d = new Date(hoy0 + 'T12:00:00'); d.setDate(d.getDate() + (7 - d.getDay()) % 7); return d.toLocaleDateString('sv-SE'); })();
  const RANGOS = {
    vencidas: ['Vencidas', '2000-01-01', isoMas(-1)],
    semana: ['Esta semana', hoy0, domingo],
    quince: ['Próximos 15 días', hoy0, isoMas(15)],
    mes: ['Próximos 30 días', hoy0, isoMas(30)],
    todo: ['Todo (vencidas + 60 días)', '2000-01-01', isoMas(60)],
  };
  // Filtros del encabezado
  const F_ESTADO = { '': 'Todos los estados', mano: 'Cargadas a mano en Shares', cargada: 'Cargadas en Shares por la app', lista: 'Listas para enviar a Shares', revisar: 'En revisión (todavía no en Shares)' };
  const F_PAGO = { '': 'Todas', sin: 'Sin proponer', propuesta: 'En una propuesta (borrador)', en_aprobacion: 'Esperando aprobación', aprobada: 'Aprobadas para pagar' };
  const estadoDe = (f) => f.origen === 'shares' ? 'mano' : f.estado === 'cargada' ? 'cargada' : ['lista', 'en_cola', 'enviando', 'error_shares'].includes(f.estado) ? 'lista' : 'revisar';
  const pagoDe = (f) => f.pago_estado && F_PAGO[f.pago_estado] ? f.pago_estado : 'sin';
  let rango = sessionStorage.getItem('pagos_rango2') || 'quince';
  if (!RANGOS[rango]) rango = 'quince';
  let fEstado = sessionStorage.getItem('pagos_f_estado') || '', fPago = sessionStorage.getItem('pagos_f_pago') || '';
  el.innerHTML = `<div class="encabezado"><div><h1>Agenda de pagos</h1><p>Lo que falta pagar, por fecha de vencimiento y con el ${txtBanco()} de cada proveedor. Incluye las facturas cargadas a mano en Shares; las ya pagadas no se muestran.</p></div>
    <div class="acciones">${puede('aprobador') ? `<button class="btn" id="b-sync-pagos">${ICO.refresh}Actualizar desde Shares</button>` : ''}<button class="btn" id="b-csv">${ICO.doc}Exportar CSV</button></div></div>
    <p class="small muted" id="sync-info" style="margin:-6px 0 12px"></p>
    <div class="seg" id="seg">${Object.entries(RANGOS).map(([k, r]) => `<button data-r="${k}" class="${k === rango ? 'on' : ''}">${r[0]}</button>`).join('')}</div>
    <div class="kpis" id="kp"></div>
    <div class="panel"><div class="cola-bar agenda-filtros"><label class="campo-buscar">${ICO.search}<input id="q" placeholder="${esExt() ? 'Filtrar por proveedor o identificador fiscal' : 'Filtrar por proveedor o CUIT'}" aria-label="Filtrar"></label>
      <label class="filtro-sel"><span>Estado</span><select id="f-estado"></select></label>
      <label class="filtro-sel"><span>Propuesta</span><select id="f-pago"></select></label>
      <button class="btn btn-ghost btn-chico hidden" id="b-limpiar">Limpiar filtros</button></div>
      <div id="lista"><div class="vacio"><span class="cargando"></span></div></div></div>`;
  let datos = null;
  const pesosDe = (f) => (f.ps_estado === 'parcial' && f.ps_pendiente != null ? Number(f.ps_pendiente) : (Number(f.total) || 0) * (!esMonLocal(f.moneda) && Number(f.cotizacion) > 1 ? Number(f.cotizacion) : 1)) * (TIPOS_NC_F.includes(Number(f.tipo_cbte_arca)) ? -1 : 1);
  const pintar = () => {
    const q = $('#q').value.trim().toLowerCase();
    const hoy = datos.hoy;
    const base = datos.facturas.map(f => ({ ...f, pesos: pesosDe(f), _est: estadoDe(f), _pago: pagoDe(f) }))
      .filter(f => !q || String(f.razon_social_emisor || '').toLowerCase().includes(q) || String(f.cuit_emisor || '').includes(q.replace(/-/g, '')));
    // Opciones de los filtros con su cantidad (según el otro filtro y la búsqueda)
    const cuenta = (campo, val, otroCampo, otroVal) => base.filter(f => (!otroVal || f[otroCampo] === otroVal) && (!val || f[campo] === val)).length;
    $('#f-estado').innerHTML = Object.entries(F_ESTADO).map(([k, t]) => `<option value="${k}" ${k === fEstado ? 'selected' : ''}>${esc(t)} (${cuenta('_est', k, '_pago', fPago)})</option>`).join('');
    $('#f-pago').innerHTML = Object.entries(F_PAGO).map(([k, t]) => `<option value="${k}" ${k === fPago ? 'selected' : ''}>${esc(t)} (${cuenta('_pago', k, '_est', fEstado)})</option>`).join('');
    $('#b-limpiar').classList.toggle('hidden', !fEstado && !fPago && !q);
    const fs = base.filter(f => (!fEstado || f._est === fEstado) && (!fPago || f._pago === fPago));
    const total = fs.reduce((a, f) => a + f.pesos, 0);
    const venc = fs.filter(f => f.fecha_vto < hoy), vencT = venc.reduce((a, f) => a + f.pesos, 0);
    const prop = fs.filter(f => f._pago !== 'sin'), propT = prop.reduce((a, f) => a + f.pesos, 0);
    const provs = new Set(fs.map(f => f.cuit_emisor)).size;
    $('#kp').innerHTML = `<div class="kpi"><div class="et">A pagar en el período</div><div class="val">${$$corto(total)}</div><div class="sub">${plu(fs.length, 'comprobante', 'comprobantes')} · ${plu(provs, 'proveedor', 'proveedores')}</div></div>
      <div class="kpi ${venc.length ? 'alerta' : ''}"><div class="et">Ya vencido</div><div class="val">${$$corto(vencT)}</div><div class="sub">${plu(venc.length, 'comprobante', 'comprobantes')}</div></div>
      <div class="kpi"><div class="et">Ya en propuestas de pago</div><div class="val">${$$corto(propT)}</div><div class="sub">${plu(prop.length, 'comprobante', 'comprobantes')} · ${plu(fs.filter(f => f._pago === 'aprobada').length, 'aprobado', 'aprobados')}</div></div>`;
    const sem = {};
    fs.forEach(f => { const k = lunesDe(f.fecha_vto); (sem[k] = sem[k] || []).push(f); });
    const claves = Object.keys(sem).sort();
    $('#lista').innerHTML = claves.length ? claves.map(k => {
      const fin = new Date(k + 'T12:00:00'); fin.setDate(fin.getDate() + 6);
      const st = sem[k].reduce((a, f) => a + f.pesos, 0);
      const esta = k === lunesDe(hoy);
      return `<div class="semana ${esta ? 'esta' : ''}"><div class="semana-t"><b>${esta ? 'Esta semana' : k < lunesDe(hoy) ? 'Semana vencida' : 'Semana'} · ${fmtF(k).slice(0, 5)} al ${fmtF(fin.toLocaleDateString('sv-SE')).slice(0, 5)}${k.slice(0, 4) !== hoy.slice(0, 4) ? '/' + k.slice(2, 4) : ''}</b><span>${sem[k].length} · <b>${$$m(st)}</b></span></div>
        <div class="tabla-wrap"><table class="tabla-agenda"><colgroup><col style="width:92px"><col><col style="width:230px"><col style="width:270px"><col style="width:160px"></colgroup><tbody>${sem[k].map(f => { const cbu = f.cbu_maestro || f.cbu_factura, alias = f.alias_maestro || f.alias_factura, difCbu = f.cbu_maestro && f.cbu_factura && f.cbu_maestro !== f.cbu_factura;
          return `<tr class="${f.id ? 'click' : ''}" ${f.id ? `data-id="${f.id}"` : ''}><td style="width:92px"><span class="mono ${f.fecha_vto < hoy ? 'txt-neg' : ''}">${fmtF(f.fecha_vto).slice(0, 5)}</span><small class="sub-celda">${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][new Date(f.fecha_vto + 'T12:00:00').getDay()]}</small></td>
          <td><div class="prov">${cuad(f.razon_social_emisor || '?')}<div><b>${esc(f.razon_social_emisor || 'Sin identificar')}</b><small class="mono">${esc(f.tipo_txt || TIPOS[f.tipo_cbte_arca] || '')} ${nroCbte(f)}</small></div></div></td>
          <td>${f.origen === 'shares' ? '<span class="badge b-recibida" title="Cargada a mano en Shares: no pasó por la app">Cargada a mano en Shares</span>' : badgeEstado(f.estado)}${f._pago !== 'sin' ? `<br><span class="badge ${EST_PAGO_F[f._pago][1]}" style="margin-top:4px">${EST_PAGO_F[f._pago][0]}</span>` : ''}${f.ps_estado === 'parcial' ? `<br><span class="badge ${EST_PAGO_SH.parcial[1]}" style="margin-top:4px">${EST_PAGO_SH.parcial[0]}</span>` : ''}</td>
          <td>${cbu ? `<span class="mono">${esc(cbu)}</span> <button class="btn-link" data-copiar="${esc(cbu)}">copiar</button>${difCbu ? `<small class="sub-celda txt-neg con-ico">${ICO.alert}distinto al de la factura</small>` : alias ? `<small class="sub-celda">${esc(alias)}</small>` : ''}` : `<span class="muted">sin ${txtBanco()}</span>`}</td>
          <td class="num"><b>${$$m(f.pesos)}</b>${f.ps_estado === 'parcial' ? `<small class="sub-celda">falta de ${$$m(f.total)}</small>` : !esMonLocal(f.moneda) ? `<small class="sub-celda">${esc(f.moneda)} ${fmtNum.format(f.total)}</small>` : ''}</td></tr>`; }).join('')}</tbody></table></div></div>`;
    }).join('') : `<div class="vacio"><span class="grande">${fEstado || fPago || q ? 'Nada coincide con los filtros' : 'Nada vence en este período'}</span>${fEstado || fPago || q ? 'Probá sacando algún filtro.' : 'Probá con otro período.'}</div>`;
    $$('#lista tr[data-id]').forEach(tr => tr.onclick = (e) => { if (e.target.closest('[data-copiar]')) return; location.hash = '#/factura/' + tr.dataset.id; });
    $$('#lista [data-copiar]').forEach(b => b.onclick = (e) => { e.stopPropagation(); copiar(b.dataset.copiar); });
    pintar.filas = fs;
  };
  const cargar = async () => {
    const r = RANGOS[rango];
    $('#lista').innerHTML = '<div class="vacio"><span class="cargando"></span></div>';
    datos = await api(`/api/pagos?desde=${r[1]}&hasta=${r[2]}`);
    const si = $('#sync-info'); if (si) si.innerHTML = datos.impagas_at || datos.shares_sync ? `Saldos según Shares, actualizados ${fmtFH(datos.impagas_at || datos.shares_sync).replace(/\.$/, '')}. Se renuevan automáticamente cada 30 minutos.` : 'Todavía no se consultó Shares.';
    pintar();
  };
  $$('#seg button').forEach(b => b.onclick = () => { rango = b.dataset.r; sessionStorage.setItem('pagos_rango2', rango); $$('#seg button').forEach(x => x.classList.toggle('on', x === b)); cargar(); });
  $('#q').oninput = () => datos && pintar();
  $('#f-estado').onchange = (e) => { fEstado = e.target.value; sessionStorage.setItem('pagos_f_estado', fEstado); pintar(); };
  $('#f-pago').onchange = (e) => { fPago = e.target.value; sessionStorage.setItem('pagos_f_pago', fPago); pintar(); };
  $('#b-limpiar').onclick = () => { fEstado = ''; fPago = ''; $('#q').value = ''; sessionStorage.removeItem('pagos_f_estado'); sessionStorage.removeItem('pagos_f_pago'); pintar(); };
  const bs = $('#b-sync-pagos');
  if (bs) bs.onclick = () => conBoton(bs, async () => { const x = await api('/api/pagos/sincronizar', { method: 'POST' }); toast(x.mensaje); setTimeout(() => { if ($('#b-sync-pagos')) cargar(); }, 18000); });
  $('#b-csv').onclick = () => descargarCsv(`agenda_pagos_${new Date().toISOString().slice(0, 10)}.csv`, [
    ['Vencimiento', esExt() ? 'Identificador fiscal' : 'CUIT', 'Proveedor', 'Comprobante', 'Estado', 'Propuesta', txtBanco(), 'Alias', 'Moneda', 'Total original', esExt() ? 'A pagar' : 'A pagar en pesos', 'ID app', 'Registro Shares'],
    ...(pintar.filas || []).map(f => [f.fecha_vto, f.cuit_emisor, f.razon_social_emisor, `${f.tipo_txt || TIPOS[f.tipo_cbte_arca] || ''} ${nroCbte(f)}`, f.origen === 'shares' ? 'Cargada a mano en Shares' : (ESTADOS[f.estado] || f.estado), f._pago === 'sin' ? '' : (EST_PAGO_F[f._pago] || [''])[0], f.cbu_maestro || f.cbu_factura || '', f.alias_maestro || f.alias_factura || '', f.moneda || 'PES', String(f.total ?? '').replace('.', ','), String(Math.round(f.pesos * 100) / 100).replace('.', ','), f.id || '', f.shares_nro_reg || '']),
  ]);
  await cargar();
}
const TIPOS_NC_F = [3, 8, 13, 53, 203, 208, 213];

// ---------------------------------------------------------------------------
//  Aprobación de pagos
//  Pili arma la propuesta (facturas cargadas en Shares + NC + pagos manuales)
//  por sociedad y fecha de pago → el Director aprueba u observa cada pago →
//  se exporta lo aprobado y se marca pagado.
// ---------------------------------------------------------------------------
const CAT_PAGO = { materia_prima: ['Materia prima', 'var(--accent)'], gasto: ['Gastos', 'var(--info)'], inversion: ['Inversión', 'var(--warn)'] };
const EST_LOTE = {
  borrador: ['Borrador', 'b-aviso'], enviado: ['Esperando aprobación', 'b-warn'], aprobado: ['Aprobada', 'b-ok'],
  parcial: ['Aprobada en parte', 'b-ok'], rechazado: ['Observada', 'b-critica'], cerrado: ['Pagada', 'b-cargada'],
};
const EST_PAGO_F = { propuesta: ['En propuesta', 'b-aviso'], en_aprobacion: ['En aprobación', 'b-warn'], aprobada: ['Pago aprobado', 'b-ok'], pagada: ['Pagada', 'b-cargada'] };
const MEDIOS_PAGO = ['Transferencia', 'eCheq', 'Cheque', 'Cheque de tercero', 'Efectivo', 'Tarjeta de crédito', 'Débito automático', 'Compensación', 'Otro'];

// Paso previo al envío al Director: medio de pago de cada ítem (sugerido por el último usado con el proveedor).
// Devuelve { [item_id]: { medio, detalle } } o null si se cancela.
function pasoMediosPago(d) {
  return new Promise((resolve) => {
    let listo = false;
    const its = [...d.items].sort((a, b) => String(a.proveedor).localeCompare(String(b.proveedor), 'es') || a.id - b.id);
    const sel = Object.fromEntries(its.map(i => [i.id, { medio: i.medio_previsto || i.medio_sugerido || 'Transferencia', detalle: i.medio_detalle || '' }]));
    const opciones = (v) => MEDIOS_PAGO.map(m => `<option ${m === v ? 'selected' : ''}>${m}</option>`).join('');
    // 2.33.3: lo que se paga en dólares (p. ej. una factura en USD de Uruguay) se muestra en dólares, no convertido a la moneda local
    const enUsd = (i) => i.moneda === 'USD' && i.importe_original != null && (d.lote?.moneda || 'PES') !== 'USD';
    const usd = (v) => 'USD ' + fmtNum.format(v);
    const plata = (i) => enUsd(i) ? usd((i.importe < 0 ? -1 : 1) * Math.abs(Number(i.importe_original))) : $$m(i.importe);
    const resumen = () => {
      const t = {};
      for (const i of its) { const k = sel[i.id].medio, x = (t[k] ||= { loc: 0, usd: 0, hayLoc: false, hayUsd: false });
        if (enUsd(i)) { x.usd += (i.importe < 0 ? -1 : 1) * Math.abs(Number(i.importe_original)); x.hayUsd = true; } else { x.loc += i.importe; x.hayLoc = true; } }
      return Object.entries(t).map(([m, x]) => `<span class="tag">${esc(m)}: <b>${[x.hayUsd ? usd(x.usd) : '', x.hayLoc ? $$m(x.loc) : ''].filter(Boolean).join(' + ')}</b></span>`).join(' ');
    };
    modal(`<h2>Medios de pago</h2>
      <p class="muted">Indicá cómo se va a pagar cada ítem antes de enviar la propuesta al Director. Se sugiere el último medio usado con cada proveedor.</p>
      <div class="medios-todos"><span class="small muted">Aplicar a todos:</span><select id="mp-todos"><option value="">—</option>${opciones('')}</select></div>
      <div class="medios-lista">${its.map(i => `<div class="medio-fila">
          <div class="medio-info"><b>${esc(i.proveedor)}</b><small>${esc(i.concepto || '')}</small></div>
          <div class="medio-imp ${i.importe < 0 ? 'txt-neg' : ''}" ${enUsd(i) ? `title="${i.factura_id || i.shares_nro_reg ? 'En Shares' : 'Equivale a'}: ${esc($$m(i.importe))}"` : ''}>${plata(i)}</div>
          <select data-mp="${i.id}" aria-label="Medio de pago de ${esc(i.proveedor)}">${opciones(sel[i.id].medio)}</select>
          <input data-md="${i.id}" maxlength="120" placeholder="Detalle (opcional): banco, n.º de cheque…" value="${esc(sel[i.id].detalle)}"></div>`).join('')}</div>
      <div class="medios-res" id="mp-res">${resumen()}</div>
      <div class="acciones" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="mp-no">Volver</button><button class="btn btn-acento" id="mp-ok">${ICO.send}Enviar al Director</button></div>`, {
      ancho: true,
      alMontar: (el, cerrar) => {
        $$('[data-mp]', el).forEach(x => x.onchange = () => { sel[x.dataset.mp].medio = x.value; $('#mp-res', el).innerHTML = resumen(); });
        $$('[data-md]', el).forEach(x => x.oninput = () => { sel[x.dataset.md].detalle = x.value; });
        $('#mp-todos', el).onchange = (e) => { const v = e.target.value; if (!v) return; $$('[data-mp]', el).forEach(x => { x.value = v; sel[x.dataset.mp].medio = v; }); $('#mp-res', el).innerHTML = resumen(); };
        $('#mp-ok', el).onclick = () => { listo = true; cerrar(); resolve(sel); };
        $('#mp-no', el).onclick = () => { cerrar(); resolve(null); };
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!listo) resolve(null); } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}
const esDirector = () => S.user?.rol === 'director';
const badgeLote = (e) => `<span class="badge ${(EST_LOTE[e] || [])[1] || ''}">${esc((EST_LOTE[e] || [e])[0])}</span>`;
const dotCat = (k) => `<i class="cat-dot" style="background:${(CAT_PAGO[k] || CAT_PAGO.gasto)[1]}"></i>`;
const nomCat = (k) => (CAT_PAGO[k] || [k])[0];
const fechaLarga = (iso) => { if (!iso) return '—'; const d = new Date(iso + 'T12:00:00'); return Number.isNaN(d.getTime()) ? fmtF(iso) : d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }); };
const appUrl = () => location.href.split('#')[0];

// Próximo día fijo de pago (hoy cuenta si hoy es ese día)
const hoyLocal = () => new Date().toLocaleDateString('sv-SE');   // 2.28.0
function proximoDiaPago(dia = 5) {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  const falta = (Number(dia) - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + falta);
  return d.toLocaleDateString('sv-SE');
}

// Barra apilada por categoría
function barraCategorias(por, total) {
  const t = Object.keys(CAT_PAGO).reduce((a, k) => a + Math.max(0, Number(por?.[k]?.total ?? por?.[k] ?? 0)), 0) || Math.abs(total) || 1;
  return `<div class="medidor cat-barra">${Object.keys(CAT_PAGO).map(k => { const v = Math.max(0, Number(por?.[k]?.total ?? por?.[k] ?? 0)); return v ? `<i style="width:${(v / t * 100).toFixed(2)}%;background:${CAT_PAGO[k][1]}" title="${esc(nomCat(k))}: ${esc($$m(v))}"></i>` : ''; }).join('')}</div>`;
}
function kpisCategorias(por, total) {
  return Object.keys(CAT_PAGO).map(k => {
    const c = por?.[k] || { total: 0, n: 0 };
    const pct = total ? Math.round(c.total / total * 100) : 0;
    return `<div class="kpi"><div class="et">${dotCat(k)}${esc(nomCat(k))}</div><div class="val">${$$corto(c.total)}</div><div class="sub">${plu(c.n, 'pago', 'pagos')} · ${pct}% del total</div></div>`;
  }).join('');
}
const chipsAlertas = (al) => (al || []).map(a => `<span class="badge ${a.grave ? 'b-critica' : a.tipo === 'manual' ? 'b-acc' : 'b-warn'}">${esc(a.texto)}</span>`).join(' ');

// Abre el PDF de una factura en otra pestaña (sirve en el celular)
async function abrirPdfFactura(id) {
  const w = window.open('', '_blank');
  try {
    const res = await api(`/api/facturas/${id}/pdf`, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    if (w) w.location = url; else location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  } catch (e) { if (w) w.close(); toast(e.message, true); }
}

function linkWhatsapp(d) {
  const nro = d.config?.director_whatsapp || '';
  const txt = `Hola! Te dejé para aprobar la propuesta de pagos de ${d.lote.empresa || fmtCuit(d.lote.cuit_empresa)} para el ${fmtF(d.lote.fecha_pago)} (${d.items.length} pagos). Entrá acá: ${appUrl()}#/pago/${d.lote.id}`;
  return `https://wa.me/${nro}?text=${encodeURIComponent(txt)}`;
}
function modalAvisoEnviado(d, aviso) {
  modal(`<h2>Propuesta enviada</h2>
    <p class="muted">${aviso ? esc(aviso) : 'Se le envía un correo al Director (sin importes). Para agilizar la aprobación podés avisarle por WhatsApp: el mensaje tampoco incluye importes, solo el enlace.'}</p>
    <div class="acciones"><a class="btn btn-acento" target="_blank" rel="noopener" href="${esc(linkWhatsapp(d))}">${ICO.chat}Avisar por WhatsApp</a><button class="btn" id="b-cerrar-av">Listo</button></div>
    ${d.config?.director_whatsapp ? '' : '<p class="small muted" style="margin-top:12px">Sugerencia: registrá el celular del Director en Propuestas de pago → Ajustes para enviarle el mensaje directamente.</p>'}`,
  { alMontar: (m, cerrar) => { $('#b-cerrar-av', m).onclick = cerrar; } });
}

// ---- Lista de propuestas (para el Director: "Aprobar pagos") ----
async function vistaPropuestas(el) {
  const dir = esDirector();
  let filtro = sessionStorage.getItem('prop_filtro') || 'activas';
  el.innerHTML = `<div class="encabezado"><div><h1>${dir ? 'Aprobar pagos' : 'Propuestas de pago'}</h1>
      <p>${dir ? 'Las propuestas que esperan tu aprobación. Tocá una para ver el detalle por Gastos, Inversión y Materia prima. Las que ya resolviste están en <a href="#/pagos-resueltos">Ya resueltas</a>.' : 'Armá la propuesta por sociedad y fecha de pago con las facturas registradas en Shares, enviala al Director para su aprobación y, una vez aprobada, registrá los pagos realizados.'}</p></div>
    ${dir ? '' : `<div class="acciones"><a class="btn" href="#/pagos-ajustes">${ICO.sliders}Ajustes</a><a class="btn btn-negro" href="#/propuesta/nueva">${ICO.coin}Nueva propuesta</a></div>`}</div>
    ${dir ? '' : '<div class="seg" id="seg"><button data-f="activas">Activas</button><button data-f="todas">Todas</button></div>'}
    <div id="lista"><div class="vacio"><span class="cargando"></span></div></div>`;
  const r = await api('/api/pagos/lotes');
  const pintar = () => {
    $$('#seg button').forEach(b => b.classList.toggle('on', b.dataset.f === filtro));
    // 2.27.0: el Director acá ve solo lo que espera su firma; lo resuelto va a "Ya resueltas", en renglones
    const ls = r.lotes.filter(l => dir ? l.estado === 'enviado' : (filtro === 'todas' || ['borrador', 'enviado', 'aprobado', 'parcial'].includes(l.estado)));
    const esperando = r.lotes.filter(l => l.estado === 'enviado');
    const monEsp = [...new Set(esperando.map(l => l.moneda_soc || 'PES'))];
    const aviso = dir && esperando.length ? `<div class="tarea lista-vivo" style="margin-bottom:16px"><div class="panel-titulo"><h2>${esperando.length === 1 ? 'Tenés 1 propuesta esperando' : `Tenés ${esperando.length} propuestas esperando`} tu aprobación</h2><span class="badge b-warn">${monEsp.map(mo => conMoneda(mo, () => $$m(esperando.filter(l => (l.moneda_soc || 'PES') === mo).reduce((a, l) => a + (l.total || 0), 0)))).join(' · ')}</span></div></div>` : '';
    // 2.24.6: Argentina por un lado y los otros países por otro (con una línea que los separa), si hay de los dos
    const esAR = (l) => /^\d{11}$/.test(String(l.cuit_empresa || ''));
    const grupos = [['Argentina', ls.filter(esAR)], ['Otros países', ls.filter(l => !esAR(l))]].filter(g => g[1].length);
    const tarjetas = (lista) => `<div class="lotes">${lista.map(l => conMoneda(l.moneda_soc, () => {
      const por = { gasto: l.t_gasto || 0, inversion: l.t_inversion || 0, materia_prima: l.t_materia_prima || 0 };
      return `<a class="lote-card ${l.estado === 'enviado' ? 'pend' : ''}" href="#/pago/${l.id}">
        <div class="lc-top"><div><b>${esc(l.empresa || fmtCuit(l.cuit_empresa))}</b><small>Pago del ${esc(fechaLarga(l.fecha_pago))} · #${l.id}</small></div>${badgeLote(l.estado)}</div>
        <div class="lc-monto">${$$m(l.total)}<small>${plu(l.n, 'pago', 'pagos')}${l.aprobado != null && ['aprobado', 'parcial', 'cerrado'].includes(l.estado) ? ` · aprobado ${$$m(l.aprobado)}` : ''}${l.por_pagar ? ` · <b>${l.por_pagar} por pagar</b>` : ''}</small></div>
        ${barraCategorias(por, l.total)}
        <div class="lc-cats">${Object.keys(CAT_PAGO).map(k => `<span>${dotCat(k)}${esc(nomCat(k))} <b>${$$corto(por[k])}</b></span>`).join('')}</div></a>`;
    })).join('')}</div>`;
    // 2.27.1: las ya resueltas (aprobadas, pagadas, observadas) van en renglones chatos; en tarjeta solo borradores y enviadas
    const enCurso = (l) => ['borrador', 'enviado'].includes(l.estado);
    const bloque = (lista) => {
      const cur = lista.filter(enCurso), res = lista.filter(l => !enCurso(l))
        .sort((a, b) => String(b.resuelto_at || b.fecha_pago).localeCompare(String(a.resuelto_at || a.fecha_pago)) || b.id - a.id);
      return (cur.length ? tarjetas(cur) : '') + (res.length ? `${cur.length ? `<h3 class="sub-t res-tit">Ya resueltas <span class="muted small">${res.length}</span></h3>` : ''}<div class="panel res-lista">${res.map(renglonLote).join('')}</div>` : '');
    };
    $('#lista').innerHTML = aviso + (ls.length ? (grupos.length > 1 ? grupos.map(([t, g]) => `<div class="lotes-grupo"><h2>${t}</h2><span class="muted small">${g.length === 1 ? '1 propuesta' : g.length + ' propuestas'}</span></div>${bloque(g)}`).join('') : bloque(ls)) : `<div class="panel"><div class="vacio"><span class="grande">${dir ? 'No hay nada para aprobar' : 'Todavía no hay propuestas'}</span>${dir ? 'Cuando se te envíe una propuesta, recibirás un aviso por correo. Las que ya resolviste están en <a href="#/pagos-resueltos">Ya resueltas</a>.' : 'Seleccioná “Nueva propuesta” para armar la primera.'}</div></div>`);
  };
  $$('#seg button').forEach(b => b.onclick = () => { filtro = b.dataset.f; sessionStorage.setItem('prop_filtro', filtro); pintar(); });
  let oculto = false; try { oculto = !!localStorage.getItem('instalar_oculto'); } catch { /* sin storage */ }
  if (dir && !esStandalone() && !oculto && matchMedia('(max-width: 860px)').matches) {
    ($('#seg') || $('#lista')).insertAdjacentHTML('beforebegin', `<div class="panel panel-pad aviso-instalar"><button class="ibtn cerrar" aria-label="No mostrar más">${ICO.x}</button>
      <img src="icons/icon-192-v2.png" alt="" width="44" height="44"><div><b>Instalala como aplicación</b><div data-instalar></div></div></div>`);
    montarInstalar(el);
    $('.aviso-instalar .cerrar', el).onclick = () => { try { localStorage.setItem('instalar_oculto', '1'); } catch { /* */ } $('.aviso-instalar', el).remove(); };
  }
  pintar();
}

// Renglón chato de una propuesta ya resuelta (Director → Ya resueltas, y Propuestas de pago)
function renglonLote(l) {
  const corta = (f) => { const d = new Date(String(f).slice(0, 10) + 'T12:00:00'); return isNaN(d) ? '—' : d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).replace('.', ''); };
  return conMoneda(l.moneda_soc, () => {
    const parte = l.estado === 'parcial' && l.aprobado != null;
    return `<a class="res-fila" href="#/pago/${l.id}">
      <span class="rf-fecha"><b>${corta(l.resuelto_at || l.fecha_pago)}</b><small>resuelta</small></span>
      <span class="rf-soc"><b>${esc(l.empresa || fmtCuit(l.cuit_empresa))}</b><small>#${l.id} · pago del ${esc(fmtF(l.fecha_pago))} · ${plu(l.n, 'pago', 'pagos')}</small></span>
      <span class="rf-est">${badgeLote(l.estado)}${l.por_pagar ? `<small>${l.por_pagar} por pagar</small>` : ''}</span>
      <span class="rf-monto"><b>${$$m(parte ? l.aprobado : l.total)}</b>${parte ? `<small>de ${$$m(l.total)}</small>` : ''}</span>
      <span class="rf-ir" aria-hidden="true">›</span></a>`;
  });
}
// 2.27.0: Director: las propuestas que ya resolvió, en renglones chatos (no en tarjetas), Argentina y otros países por separado
async function vistaPagosResueltos(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Ya resueltas</h1><p>Las propuestas que ya aprobaste u observaste, de la más nueva a la más vieja. Tocá una para ver el detalle.</p></div></div>
    <div class="cola-bar panel" style="margin-bottom:14px"><label class="campo-buscar">${ICO.search}<input id="q-res" placeholder="Buscar por sociedad o número" aria-label="Buscar"></label></div>
    <div id="lista"><div class="vacio"><span class="cargando"></span></div></div>`;
  const r = await api('/api/pagos/lotes');
  const todas = r.lotes.filter(l => ['aprobado', 'parcial', 'rechazado', 'cerrado'].includes(l.estado))
    .sort((a, b) => String(b.resuelto_at || b.fecha_pago).localeCompare(String(a.resuelto_at || a.fecha_pago)) || b.id - a.id);
  const esAR = (l) => /^\d{11}$/.test(String(l.cuit_empresa || ''));
  const normQ = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const renglon = renglonLote;
  const pintar = () => {
    const q = normQ($('#q-res', el).value || '');
    const ls = todas.filter(l => !q || normQ(`${l.empresa || ''} ${l.cuit_empresa} #${l.id} ${l.id}`).includes(q));
    const grupos = [['Argentina', ls.filter(esAR)], ['Otros países', ls.filter(l => !esAR(l))]].filter(g => g[1].length);
    $('#lista', el).innerHTML = !ls.length ? `<div class="panel"><div class="vacio"><span class="grande">${todas.length ? 'Ninguna coincide' : 'Todavía no resolviste ninguna'}</span></div></div>`
      : grupos.map(([t, g]) => `${grupos.length > 1 ? `<div class="lotes-grupo"><h2>${t}</h2><span class="muted small">${g.length === 1 ? '1 propuesta' : g.length + ' propuestas'}</span></div>` : ''}<div class="panel res-lista">${g.map(renglon).join('')}</div>`).join('');
  };
  $('#q-res', el).oninput = pintar;
  pintar();
}

// ---- Armar / editar propuesta ----
async function vistaPropuestaEditar(el, id) {
  if (!puede('aprobador')) throw new Error('Necesitás rol aprobador para armar propuestas de pago.');
  id = id ? Number(id) : null;
  const [emps, lotes, previo] = await Promise.all([api('/api/empresas'), api('/api/pagos/lotes?estado=enviado'), id ? api('/api/pagos/lotes/' + id) : null]);
  if (previo && !previo.puede.editar) throw new Error('Esta propuesta ya no se puede editar (está ' + (EST_LOTE[previo.lote.estado] || [previo.lote.estado])[0].toLowerCase() + ').');
  const empresas = (emps.empresas || []).filter(e => e.activa !== 0);
  if (!empresas.length) throw new Error('No hay ninguna sociedad cargada.');
  const cfg = lotes.config || { dia_pago: 5 };
  // 2.34.0: Uruguay: los pagos manuales y las proformas también se pueden pagar en dólares (importe en USD + cotización)
  const montoMan = (i) => /^U\d*$/.test(String(previo?.lote.cuit_empresa || '')) && i.moneda === 'USD' && i.importe_original
    ? { importe: i.importe_original, moneda_pago: 'USD', cotizacion: i.cotizacion || '' } : { importe: i.importe };
  // Estado del editor
  const st = {
    empresa: previo?.lote.cuit_empresa || (empresas.some(e => e.cuit === sessionStorage.getItem('prop_empresa')) ? sessionStorage.getItem('prop_empresa') : empresas[0].cuit),
    fecha: previo?.lote.fecha_pago || hoyLocal(),   // 2.28.0: por defecto, el día en que se arma
    nota: previo?.lote.nota || '',
    sel: new Map((previo?.items || []).filter(i => i.factura_id || i.shares_nro_reg).map(i => [i.factura_id || -Number(i.shares_nro_reg), i.categoria])), // factura_id (negativo = cargada a mano en Shares) → categoría
    manuales: (previo?.items || []).filter(i => !i.factura_id && !i.shares_nro_reg).map(i => i.proforma
      ? { proforma: true, proveedor_ext_id: i.proveedor_ext_id, proveedor: i.proveedor, cuit_proveedor: i.cuit_proveedor || '', concepto: String(i.concepto || '').replace(/^Proforma: /, ''), ...montoMan(i), categoria: i.categoria, cbu: i.cbu || '', proforma_file_id: i.proforma_file_id || null, proforma_nombre: i.proforma_nombre || null }
      : { proveedor: i.proveedor, cuit_proveedor: i.cuit_proveedor || '', concepto: String(i.concepto || '').replace(/^Pago manual: /, ''), ...montoMan(i), categoria: i.categoria, cbu: i.cbu || '' }),
    cand: [], primera: !previo,
    // 2.25.0: Uruguay: facturas que se pagan en dólares → monto en USD (texto del casillero)
    usd: new Map((previo?.items || []).filter(i => (i.factura_id || i.shares_nro_reg) && i.moneda === 'USD' && i.importe_original).map(i => [i.factura_id || -Number(i.shares_nro_reg), String(Math.abs(i.importe_original))])),
  };
  const pagaUsd = () => /^U\d*$/.test(String(st.empresa || ''));
  const manUsd = (m) => pagaUsd() && m.moneda_pago === 'USD';
  const manLocal = (m) => manUsd(m) ? Math.round((Number(m.importe) || 0) * (Number(m.cotizacion) || 0) * 100) / 100 : Number(m.importe) || 0;
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  el.innerHTML = `<div class="encabezado"><div><h1>${id ? `Editar propuesta #${id}` : 'Nueva propuesta de pagos'}</h1>
      <p>Solo aparecen facturas <b>cargadas en Shares</b> de la sociedad elegida que no estén en otra propuesta. Vienen tildadas las que vencen hasta la fecha de pago (y sus notas de crédito).</p></div></div>
    <div class="panel panel-pad"><div class="prop-cab">
      <div class="campo"><label>Sociedad</label>${empresas.length === 1 ? `<div class="campo-fijo">${esc(empresas[0].razon_social)}${empresas[0].ext ? '' : ` <span class="mono muted small">${fmtCuit(empresas[0].cuit)}</span>`}</div>` : `<select id="p-emp">${empresas.map(e => `<option value="${esc(e.cuit)}" ${e.cuit === st.empresa ? 'selected' : ''}>${esc(e.razon_social)} (${fmtCuit(e.cuit)})</option>`).join('')}</select>`}</div>
      <div class="campo"><label>Fecha de pago</label><input type="date" id="p-fecha" value="${esc(st.fecha)}"><div class="chips fechas-rap" id="p-fechas"></div></div>
      <div class="campo"><label>Nota para el Director (opcional)</label><input id="p-nota" maxlength="500" value="${esc(st.nota)}" placeholder="Ej.: adelantamos Lácteos por el aumento"></div></div></div>
    <div class="panel"><div class="cola-bar"><label class="campo-buscar">${ICO.search}<input id="q" placeholder="${esExt() ? 'Filtrar por proveedor, identificador fiscal o cuenta' : 'Filtrar por proveedor, CUIT o cuenta'}" aria-label="Filtrar"></label>
      <span class="acciones"><button class="btn btn-chico" id="b-sug">Tildar sugeridas</button><button class="btn btn-chico" id="b-todas">Todas</button><button class="btn btn-chico btn-ghost" id="b-ning">Ninguna</button></span></div>
      <div id="cand"><div class="vacio"><span class="cargando"></span></div></div></div>
    <div class="panel"><div class="panel-titulo"><h2>Pagos sin factura en la app</h2><span class="ayuda">${esExt() ? 'Proformas (pagos por adelantado a un proveedor de la base, sin factura todavía), impuestos, sueldos u otros.' : 'Anticipos, impuestos, sueldos u otros.'} También requieren la aprobación del Director.</span></div>
      <div id="manuales" class="panel-pad"></div></div>
    <div class="barra-acciones" id="barra"></div>`;

  const catSel = (val, attr) => `<select ${attr} class="sel-cat">${Object.entries(CAT_PAGO).map(([k, v]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>`;
  const totales = () => {
    const por = { gasto: { total: 0, n: 0 }, inversion: { total: 0, n: 0 }, materia_prima: { total: 0, n: 0 } };
    const netos = {};
    for (const c of st.cand) if (st.sel.has(c.factura_id)) {
      const k = st.sel.get(c.factura_id) || c.categoria; por[k].total += c.importe; por[k].n++;
      netos[c.cuit_proveedor] = (netos[c.cuit_proveedor] || 0) + c.importe;
    }
    for (const m of st.manuales) { const k = m.categoria || 'gasto'; por[k].total += manLocal(m); por[k].n++; }
    const total = Object.values(por).reduce((a, c) => a + c.total, 0);
    const neg = Object.entries(netos).filter(([, v]) => v < -0.009).map(([c]) => st.cand.find(x => x.cuit_proveedor === c)?.proveedor);
    // 2.25.0: lo que se paga en dólares (Uruguay)
    let usd = 0, enUsd = 0, sinUsd = 0;
    if (pagaUsd()) for (const c of st.cand) if (st.sel.has(c.factura_id) && st.usd.has(c.factura_id)) {
      const v = Number(st.usd.get(c.factura_id)) || 0; enUsd += c.importe; if (v > 0) usd += (c.importe < 0 ? -v : v); else sinUsd++;
    }
    for (const m of st.manuales) if (manUsd(m)) { usd += Number(m.importe) || 0; enUsd += manLocal(m); }
    return { por, total, n: Object.values(por).reduce((a, c) => a + c.n, 0), neg, usd, enUsd, sinUsd };
  };
  // Los botones se pintan una sola vez: si se re-pintaran al escribir un importe, el "change" del
  // campo (que dispara al tocar el botón) los reemplazaría en medio del clic y el clic se perdería.
  $('#barra').innerHTML = `<div class="principal" id="barra-tot"></div>
    <button class="btn" id="b-guardar">Guardar borrador</button><button class="btn btn-acento" id="b-enviar">${ICO.send}Guardar y enviar al Director</button>`;
  $('#b-guardar').onclick = () => conBoton($('#b-guardar'), () => guardar(false));
  $('#b-enviar').onclick = () => conBoton($('#b-enviar'), () => guardar(true));
  const pintarBarra = () => {
    const t = totales();
    $('#barra-tot').innerHTML = `<div class="small muted">${plu(t.n, 'pago', 'pagos')} · ${Object.keys(CAT_PAGO).map(k => `${dotCat(k)}${esc(nomCat(k))} ${$$corto(t.por[k].total)}`).join(' · ')}</div>
        <div style="font:800 22px var(--display)">${$$m(t.total)}</div>${t.enUsd || t.usd ? `<div class="small">Se paga: <b>${$$m(t.total - t.enUsd)}</b> + <b>USD ${fmtNum.format(t.usd)}</b>${t.sinUsd ? ` <span class="txt-neg">· falta el importe en USD de ${t.sinUsd}</span>` : ''}</div>` : ''}${t.neg.length ? `<div class="small txt-neg con-ico">${ICO.alert}Las NC de ${esc(t.neg.join(', '))} superan sus facturas</div>` : ''}`;
  };
  // 2.25.0: Uruguay: moneda en que se paga cada factura (Shares la trae en pesos uruguayos)
  const monPagoCelda = (f) => {
    if (!st.sel.has(f.factura_id)) return '<span class="muted small">—</span>';
    const u = st.usd.has(f.factura_id);
    return `<div class="pago-mon"><select data-mon="${f.factura_id}" aria-label="Moneda de pago"><option value="">$ UY</option><option value="USD" ${u ? 'selected' : ''}>USD</option></select>${u ? `<input data-usd="${f.factura_id}" type="number" step="0.01" min="0" inputmode="decimal" class="num" placeholder="Importe en USD" aria-label="Importe en dólares" value="${esc(st.usd.get(f.factura_id) || '')}">` : ''}</div>`;
  };
  const pintarCand = () => {
    const q = ($('#q').value || '').trim().toLowerCase();
    const grupos = new Map();
    for (const c of st.cand) {
      if (q && !`${c.proveedor} ${c.cuit_proveedor} ${c.cuenta_den || ''} ${c.cuenta || ''}`.toLowerCase().includes(q.replace(/-/g, ''))) continue;
      if (!grupos.has(c.cuit_proveedor)) grupos.set(c.cuit_proveedor, []);
      grupos.get(c.cuit_proveedor).push(c);
    }
    if (!st.cand.length) { $('#cand').innerHTML = '<div class="vacio"><span class="grande">No hay facturas para proponer</span>No hay facturas de esta sociedad registradas en Shares y disponibles. Podés agregar pagos manuales a continuación.</div>'; return; }
    $('#cand').innerHTML = `<div class="tabla-wrap"><table class="tabla-cand"><thead><tr><th style="width:32px"></th><th>Comprobante</th><th>Vence</th><th>Cuenta</th><th>Categoría</th><th class="num">Importe</th>${pagaUsd() ? '<th>Se paga en</th>' : ''}</tr></thead><tbody>
      ${[...grupos.entries()].map(([cuit, fs]) => {
        const f0 = fs[0];
        const selN = fs.filter(f => st.sel.has(f.factura_id));
        const sub = selN.reduce((a, f) => a + f.importe, 0);
        const todas = selN.length === fs.length;
        return `<tr class="grupo-prov"><td><input type="checkbox" data-prov="${esc(cuit)}" ${todas ? 'checked' : ''} ${selN.length && !todas ? 'data-mixto="1"' : ''} aria-label="Tildar todo el proveedor"></td>
          <td colspan="3"><div class="prov">${cuad(f0.proveedor)}<div><b>${esc(f0.proveedor)}</b><small class="mono">${fmtCuit(cuit)} · ${f0.cbu ? esc(f0.cbu) : 'sin ' + txtBanco()}${f0.alias ? ' · ' + esc(f0.alias) : ''}</small></div></div>${f0.alertas?.length ? `<div class="chips" style="margin-top:6px">${chipsAlertas(f0.alertas)}</div>` : ''}</td>
          <td class="small muted">${selN.length}/${fs.length}</td><td class="num"><b>${selN.length ? $$m(sub) : '—'}</b></td>${pagaUsd() ? '<td></td>' : ''}</tr>
          ${fs.map(f => `<tr class="${st.sel.has(f.factura_id) ? '' : 'apagada'}"><td><input type="checkbox" data-fid="${f.factura_id}" ${st.sel.has(f.factura_id) ? 'checked' : ''} aria-label="Incluir"></td>
            <td>${f.origen === 'shares' ? `<span class="mono">${esc(f.comprobante)}</span> <span class="badge b-recibida" title="Cargada a mano en Shares: no pasó por la app (sin PDF)">Cargada a mano en Shares</span>` : `<a href="#/factura/${f.factura_id}" target="_blank" class="mono">${esc(f.comprobante)}</a>`}${f.es_nc ? ' <span class="badge b-acc">NC</span>' : ''}<small class="sub-celda">Emitida ${fmtF(f.fecha_emision)}${f.shares_ref ? ' · Shares ' + esc(f.shares_ref) : ''}</small>${(f.proformas || []).map(p => `<button type="button" class="btn btn-chico btn-acento prof-vinc" data-vinc="${p.item_id}" data-vf="${f.factura_id}" title="Esta factura es la de la proforma ${esc(p.concepto)}: queda como pagada y sale de la lista">${ICO.check}<span>Es la de la proforma ${esc(p.concepto)} (${$$m(p.importe)})</span></button>`).join('')}</td>
            <td class="mono ${f.vencida ? 'txt-neg' : ''}">${fmtF(f.fecha_vto)}</td>
            <td class="small">${f.cuenta ? `<span class="mono">${esc(f.cuenta)}</span> ${esc(f.cuenta_den || '')}` : '<span class="muted">sin cuenta</span>'}</td>
            <td>${catSel(st.sel.get(f.factura_id) || f.categoria, `data-cat="${f.factura_id}"`)}</td>
            <td class="num"><b class="${f.importe < 0 ? 'txt-neg' : ''}">${$$m(f.importe)}</b>${!esMonLocal(f.moneda) ? `<small class="sub-celda">${esc(f.moneda)} ${fmtNum.format(f.importe_original)} × ${fmtNum.format(f.cotizacion)}</small>` : ''}</td>${pagaUsd() ? `<td>${monPagoCelda(f)}</td>` : ''}</tr>`).join('')}`;
      }).join('') || '<tr><td colspan="6" class="muted">Nada coincide con el filtro.</td></tr>'}</tbody></table></div>`;
    $$('[data-mixto]', $('#cand')).forEach(c => { c.indeterminate = true; });
    // 2.33.0: la app no estuvo segura de qué factura era la de una proforma: se vincula a mano y sale de la lista al instante
    $$('[data-vinc]', $('#cand')).forEach(b => b.onclick = () => {
      const fid = Number(b.dataset.vf), item = Number(b.dataset.vinc);
      const antes = st.cand;
      st.cand = st.cand.filter(c => c.factura_id !== fid).map(c => c.proformas ? { ...c, proformas: c.proformas.filter(p => p.item_id !== item) } : c)
        .map(c => c.proformas && !c.proformas.length ? { ...c, proformas: undefined, alertas: (c.alertas || []).filter(a => a.tipo !== 'proforma_suelta') } : c);
      st.sel.delete(fid); pintarCand(); pintarBarra(); toast('Factura vinculada a la proforma: queda como pagada');
      api(`/api/pagos/proformas/${item}/vincular`, { method: 'POST', body: { factura_id: fid } })
        .catch(err => { st.cand = antes; if ($('#cand')) { pintarCand(); pintarBarra(); } toast('No se pudo vincular: ' + err.message, true); });
    });
    $$('[data-fid]', $('#cand')).forEach(c => c.onchange = () => {
      const f = st.cand.find(x => x.factura_id === Number(c.dataset.fid));
      if (c.checked) st.sel.set(f.factura_id, $(`[data-cat="${f.factura_id}"]`).value); else st.sel.delete(f.factura_id);
      pintarCand(); pintarBarra();
    });
    $$('[data-prov]', $('#cand')).forEach(c => c.onchange = () => {
      for (const f of st.cand.filter(x => x.cuit_proveedor === c.dataset.prov)) { if (c.checked) st.sel.set(f.factura_id, st.sel.get(f.factura_id) || f.categoria); else st.sel.delete(f.factura_id); }
      pintarCand(); pintarBarra();
    });
    $$('[data-mon]', $('#cand')).forEach(s => s.onchange = () => {
      const fid = Number(s.dataset.mon);
      if (s.value === 'USD') st.usd.set(fid, st.usd.get(fid) || ''); else st.usd.delete(fid);
      pintarCand(); pintarBarra();
      if (s.value === 'USD') $(`[data-usd="${fid}"]`)?.focus();
    });
    $$('[data-usd]', $('#cand')).forEach(i => i.oninput = () => { st.usd.set(Number(i.dataset.usd), i.value); pintarBarra(); });
    $$('[data-cat]', $('#cand')).forEach(s => s.onchange = () => {
      const fid = Number(s.dataset.cat); const f = st.cand.find(x => x.factura_id === fid); f.categoria = s.value;
      if (st.sel.has(fid)) st.sel.set(fid, s.value);
      pintarBarra();
    });
  };
  const celdaImporte = (m, i) => {
    const inp = `<input data-m="${i}" data-k="importe" type="number" step="0.01" min="0" inputmode="decimal" class="num" value="${esc(m.importe ?? '')}" aria-label="Importe" style="width:130px">`;
    if (!pagaUsd()) return `<td data-l="Importe">${inp}</td>`;
    return `<td data-l="Importe"><div class="man-mon"><select data-mmon="${i}" aria-label="Moneda de pago"><option value="">$ UY</option><option value="USD" ${manUsd(m) ? 'selected' : ''}>USD</option></select>${inp}</div></td>
        <td data-l="Cotización">${manUsd(m) ? `<input data-m="${i}" data-k="cotizacion" type="number" step="0.0001" min="0" inputmode="decimal" class="num" value="${esc(m.cotizacion ?? '')}" placeholder="$ UY por USD" aria-label="Cotización">` : '<input class="num" value="" disabled aria-label="Cotización">'}</td>`;
  };
  const pintarManuales = () => {
    $('#manuales').innerHTML = (st.manuales.length ? `<div class="tabla-wrap"><table class="tabla-manuales${pagaUsd() ? ' con-usd' : ''}"><colgroup><col class="c-prov"><col class="c-id"><col class="c-mot"><col class="c-cat"><col class="c-iban"><col class="c-imp">${pagaUsd() ? '<col class="c-cot">' : ''}<col class="c-acc"></colgroup><thead><tr><th>Proveedor / beneficiario</th><th>${esExt() ? 'Id. fiscal' : 'CUIT'}</th><th>Motivo</th><th>Categoría</th><th>${txtBanco()}</th><th class="num">Importe${pagaUsd() ? '' : ' ' + esc(S.simbolo || '$')}</th>${pagaUsd() ? '<th class="num" title="Pesos uruguayos por dólar">Cotización</th>' : ''}<th></th></tr></thead><tbody>
      ${st.manuales.map((m, i) => m.proforma ? `<tr class="fila-prof"><td data-l="Proveedor"><button type="button" class="btn btn-chico prof-prov" data-mprov="${i}" title="Elegir el proveedor de la base">${ICO.search}<span>${m.proveedor_ext_id ? esc(m.proveedor) : 'Elegir proveedor'}</span></button></td>
        <td class="mono small prof-id" data-l="Id. fiscal">${m.proveedor_ext_id ? esc(m.cuit_proveedor || 'N.º ' + m.proveedor_ext_id) : '<span class="muted">—</span>'}</td>
        <td data-l="Motivo"><label class="prof-mot"><span>Proforma</span><input data-m="${i}" data-k="concepto" value="${esc(m.concepto)}" placeholder="número" aria-label="Número de proforma"></label></td>
        <td data-l="Categoría">${catSel(m.categoria || 'gasto', `data-m="${i}" data-k="categoria"`)}</td>
        <td data-l="${txtBanco()}"><input data-m="${i}" data-k="cbu" class="mono" value="${esc(m.cbu)}" placeholder="${m.proveedor_ext_id ? 'sin IBAN en la base' : 'se completa solo'}" style="width:200px"></td>
        ${celdaImporte(m, i)}
        <td class="prof-acc" data-l=""><button type="button" class="btn btn-chico ${m.proforma_file_id ? 'on' : ''}" data-mpdf="${i}" title="${m.subiendo ? 'Subiendo…' : m.proforma_file_id ? esc(m.proforma_nombre || 'PDF adjunto') + ' (tocá para cambiarlo)' : 'Adjuntar el PDF de la proforma (opcional)'}">${m.subiendo ? '<span class="cargando chico"></span>' : m.proforma_file_id ? ICO.check : ICO.upload}<span>PDF</span></button><button class="btn btn-chico btn-rojo" data-mdel="${i}" aria-label="Quitar">${ICO.x}</button></td></tr>`
      : `<tr><td data-l="Proveedor"><input data-m="${i}" data-k="proveedor" value="${esc(m.proveedor)}" placeholder="Ej.: ARCA"></td>
        <td data-l="Id. fiscal"><input data-m="${i}" data-k="cuit_proveedor" class="mono" value="${esc(m.cuit_proveedor)}" placeholder="opcional" style="width:130px"></td>
        <td data-l="Motivo"><input data-m="${i}" data-k="concepto" value="${esc(m.concepto)}" placeholder="Ej.: Plan de pagos cuota 3"></td>
        <td data-l="Categoría">${catSel(m.categoria || 'gasto', `data-m="${i}" data-k="categoria"`)}</td>
        <td data-l="${txtBanco()}"><input data-m="${i}" data-k="cbu" class="mono" value="${esc(m.cbu)}" placeholder="opcional" style="width:200px"></td>
        ${celdaImporte(m, i)}
        <td data-l=""><button class="btn btn-chico btn-rojo" data-mdel="${i}" aria-label="Quitar">${ICO.x}</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small" style="margin:0 0 10px">No hay pagos manuales.</p>')
      + (st.manuales.some(manUsd) ? '<p class="muted small" style="margin:8px 0 10px">Se paga el importe en dólares. La cotización se usa para sumarlo al total en pesos uruguayos.</p>' : '')
      + `<div class="acciones"><button class="btn btn-chico" id="b-addm">+ Agregar pago manual</button>${esExt() ? '<button class="btn btn-chico" id="b-addp">+ Agregar proforma</button>' : ''}</div><input type="file" id="prof-f" accept="application/pdf" hidden>`;
    $$('[data-m]', $('#manuales')).forEach(inp => inp.oninput = inp.onchange = () => { const m = st.manuales[inp.dataset.m]; m[inp.dataset.k] = inp.dataset.k === 'importe' ? Number(inp.value) || 0 : inp.value; pintarBarra(); });
    $$('[data-mmon]', $('#manuales')).forEach(s => s.onchange = () => {
      const i = Number(s.dataset.mmon), m = st.manuales[i];
      if (s.value === 'USD') { m.moneda_pago = 'USD'; if (!m.cotizacion) m.cotizacion = st.cotUsd || ''; } else delete m.moneda_pago;
      pintarManuales(); pintarBarra();
      $(`[data-m="${i}"][data-k="importe"]`)?.focus();
    });
    $$('[data-mdel]', $('#manuales')).forEach(b => b.onclick = () => { st.manuales.splice(Number(b.dataset.mdel), 1); pintarManuales(); pintarBarra(); });
    $('#b-addm').onclick = () => { st.manuales.push({ proveedor: '', cuit_proveedor: '', concepto: '', importe: '', categoria: 'gasto', cbu: '' }); pintarManuales(); $(`[data-m="${st.manuales.length - 1}"][data-k="proveedor"]`)?.focus(); };
    // 2.33.0: proformas: el proveedor se elige de la base (trae su identificador fiscal y su IBAN); el PDF es opcional
    if ($('#b-addp')) $('#b-addp').onclick = () => { st.manuales.push({ proforma: true, proveedor_ext_id: null, proveedor: '', cuit_proveedor: '', concepto: '', importe: '', categoria: 'gasto', cbu: '' }); pintarManuales(); elegirProvProforma(st.manuales.length - 1); };
    $$('[data-mprov]', $('#manuales')).forEach(b => b.onclick = () => elegirProvProforma(Number(b.dataset.mprov)));
    $$('[data-mpdf]', $('#manuales')).forEach(b => b.onclick = () => { if (st.manuales[b.dataset.mpdf]?.subiendo) return; const f = $('#prof-f'); f.value = ''; f.dataset.i = b.dataset.mpdf; f.click(); });
    $('#prof-f').onchange = (e) => {
      const file = e.target.files[0], m = st.manuales[Number(e.target.dataset.i)];
      if (!file || !m) return;
      if (file.size > 10e6) { toast('El archivo es muy pesado (máximo 10 MB).', true); return; }
      // Se sube por atrás: la pantalla sigue libre y, al guardar, se espera solo si todavía no terminó
      m.subiendo = (async () => {
        try {
          const b64 = await new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = err; fr.readAsDataURL(file); });
          const r = await api('/api/pagos/proformas/archivo', { method: 'POST', body: { pdf_base64: b64, proveedor: m.proveedor, concepto: m.concepto } });
          m.proforma_file_id = r.file_id; m.proforma_nombre = r.nombre;
        } catch (err) { toast('No se pudo subir el PDF de la proforma: ' + err.message, true); }
        finally { m.subiendo = null; if ($('#manuales')) pintarManuales(); }
      })();
      pintarManuales();
    };
  };
  const elegirProvProforma = (i) => {
    const m = st.manuales[i];
    if (!m) return;
    modal(`<h2 style="margin-bottom:4px">Proveedor de la proforma</h2><p class="muted small" style="margin:0 0 12px">Buscalo en la base de proveedores de la sociedad: trae su identificador fiscal y su IBAN.</p>
      <div class="campo"><label for="pp-q">Buscar</label><input id="pp-q" placeholder="Nombre o identificador fiscal" autocomplete="off"></div>
      <div id="pp-res" class="prov-res"><p class="small muted">Escribí al menos dos letras.</p></div>`, {
      alMontar: (el, cerrar) => {
        let deb, ult = '';
        const q = $('#pp-q', el);
        q.oninput = () => { clearTimeout(deb); deb = setTimeout(async () => {
          const t = q.value.trim(); ult = t;
          if (t.length < 2) { $('#pp-res', el).innerHTML = '<p class="small muted">Escribí al menos dos letras.</p>'; return; }
          $('#pp-res', el).innerHTML = '<span class="cargando"></span>';
          const rr = await api(`/api/ext/proveedores?pais=${encodeURIComponent(st.empresa)}&q=${encodeURIComponent(t)}&limite=15`).catch((e) => ({ proveedores: [], error: e.message }));
          if (t !== ult) return;
          $('#pp-res', el).innerHTML = rr.proveedores.length ? rr.proveedores.map(p => `<button type="button" class="prov-op" data-pp="${p.id}"><b>${esc(p.razon_social || 'N.º ' + p.id)}</b><small class="mono">N.º ${p.id}${p.nif ? ' · ' + esc(p.nif) : ''}${p.iban ? ' · ' + esc(p.iban) : ' · sin IBAN'}</small></button>`).join('')
            : `<p class="small muted">${rr.error ? esc(rr.error) : 'No está en la base de proveedores de esta sociedad. Para cargarlo, pedilo a contabilidad (se da de alta en Shares).'}</p>`;
          $$('[data-pp]', el).forEach(b => b.onclick = () => {
            const p = rr.proveedores.find(x => String(x.id) === b.dataset.pp);
            Object.assign(m, { proveedor_ext_id: p.id, proveedor: p.razon_social || 'N.º ' + p.id, cuit_proveedor: p.nif_norm || p.nif || 'N.º ' + p.id, cbu: p.iban || m.cbu || '' });
            cerrar(); pintarManuales(); pintarBarra();
            $(`[data-m="${i}"][data-k="concepto"]`)?.focus();
          });
        }, 220); };
      },
    });
  };
  const cargarCand = async () => {
    $('#cand').innerHTML = '<div class="vacio"><span class="cargando"></span></div>';
    const r = await api(`/api/pagos/candidatas?empresa=${encodeURIComponent(st.empresa)}&fecha=${encodeURIComponent(st.fecha)}${id ? '&lote=' + id : ''}`);
    st.cand = r.candidatas; st.cotUsd = r.cotizacion_usd || null;
    if (r.actualizando_pagos && !st.reconsulta) {
      // Se están verificando pagos en Shares: se recargan las candidatas una vez cuando termina (las pagas desaparecen)
      st.reconsulta = true;
      toast(`Verificando en Shares el estado de pago de ${plu(r.actualizando_pagos, 'factura', 'facturas')}…`);
      setTimeout(() => { if ($('#cand')) cargarCand().then(() => toast('Estado de pago actualizado desde Shares')).catch(() => null); }, 18000);
    }
    const ids = new Set(st.cand.map(c => c.factura_id));
    for (const fid of [...st.sel.keys()]) if (!ids.has(fid)) st.sel.delete(fid);   // cambió la sociedad o ya no está libre
    if (st.primera) { for (const c of st.cand) if (c.sugerida) st.sel.set(c.factura_id, c.categoria); st.primera = false; }
    pintarCand(); pintarBarra();
  };
  const guardar = async (enviar) => {
    const t = totales();
    if (!t.n) throw new Error('La propuesta está vacía.');
    const profs = st.manuales.filter(m => m.proforma);
    if (profs.some(m => !m.proveedor_ext_id)) throw new Error('Hay una proforma sin proveedor: elegilo de la base o quitala.');
    if (profs.some(m => !String(m.concepto || '').trim())) throw new Error('Completá el número de cada proforma.');
    if (profs.some(m => !(Number(m.importe) > 0))) throw new Error('Completá el importe de cada proforma.');
    if (profs.some(m => m.subiendo)) await Promise.all(profs.map(m => m.subiendo).filter(Boolean));
    if (t.neg.length) throw new Error(`Las notas de crédito de ${t.neg.join(', ')} superan sus facturas: tildá las facturas o sacá la NC.`);
    if (t.sinUsd) throw new Error(t.sinUsd === 1 ? 'Hay una factura marcada en dólares sin el importe en USD: completalo o pasala a pesos.' : `Hay ${t.sinUsd} facturas marcadas en dólares sin el importe en USD: completalos o pasalas a pesos.`);
    const manU = st.manuales.filter(manUsd);
    if (manU.some(m => !(Number(m.importe) > 0))) throw new Error('Completá el importe en dólares de cada pago manual en USD.');
    if (manU.some(m => !(Number(m.cotizacion) > 1))) throw new Error('Completá la cotización (pesos uruguayos por dólar) de cada pago manual en USD.');
    const usdDe = (fid) => pagaUsd() && st.usd.has(fid) ? { moneda_pago: 'USD', importe_usd: Number(st.usd.get(fid)) || 0 } : {};
    const body = { cuit_empresa: st.empresa, fecha_pago: st.fecha, nota: $('#p-nota').value.trim(),
      facturas: [...st.sel.entries()].map(([factura_id, categoria]) => ({ factura_id, categoria, ...usdDe(factura_id) })),
      manuales: st.manuales.filter(m => m.proforma || m.proveedor || m.concepto || m.importe).map(({ subiendo, ...m }) => m) };
    let d;
    try { d = await api(id ? '/api/pagos/lotes/' + id : '/api/pagos/lotes', { method: id ? 'PUT' : 'POST', body }); }
    catch (err) { if (/paga en Shares/.test(err.message)) cargarCand().catch(() => null); throw err; }   // se quita sola de la lista
    // Ya existe: si se vuelve a guardar o enviar desde esta misma pantalla, se actualiza esa propuesta (no se crea otra)
    if (!id && d?.lote?.id) id = d.lote.id;
    sessionStorage.setItem('prop_empresa', st.empresa);
    if (!enviar) { toast('Borrador guardado'); location.hash = '#/pago/' + d.lote.id; return; }
    const medios = await pasoMediosPago(d);
    if (!medios) { toast('La propuesta quedó guardada como borrador.'); location.hash = '#/pago/' + d.lote.id; return; }
    let e;
    try { e = await api(`/api/pagos/lotes/${d.lote.id}/enviar`, { method: 'POST', body: { app_url: appUrl(), medios } }); }
    catch (err) { location.hash = '#/pago/' + d.lote.id; setTimeout(() => toast(err.message, true), 400); return; }
    location.hash = '#/pago/' + d.lote.id;
    setTimeout(() => modalAvisoEnviado(e, e.aviso), 300);
  };
  if ($('#p-emp')) $('#p-emp').onchange = (e) => { st.empresa = e.target.value; st.sel.clear(); st.usd.clear(); if (!pagaUsd()) st.manuales.forEach(m => { delete m.moneda_pago; }); pintarManuales(); st.primera = true; pintarFechas(); cargarCand().catch(err => toast(err.message, true)); };
  // 2.28.0: atajos de fecha: hoy, o el próximo día fijo de la sociedad elegida
  const diaFijo = () => { const k = /^\d{11}$/.test(String(st.empresa)) ? 'ARGENTINA' : st.empresa; const m = cfg.dias_pago_soc || {}; return m[k] !== undefined ? m[k] : (cfg.dia_pago_general ?? cfg.dia_pago ?? 5); };
  const ponerFecha = (f) => { if (!f || f === st.fecha) { pintarFechas(); return; } st.fecha = f; $('#p-fecha').value = f; pintarFechas(); cargarCand().catch(err => toast(err.message, true)); };
  const pintarFechas = () => {
    const hoy = hoyLocal(), fijo = proximoDiaPago(diaFijo());
    $('#p-fechas').innerHTML = `<button type="button" class="btn btn-chico ${st.fecha === hoy ? 'on' : ''}" data-fecha="${hoy}">Hoy</button>`
      + (fijo !== hoy ? `<button type="button" class="btn btn-chico ${st.fecha === fijo ? 'on' : ''}" data-fecha="${fijo}">Día fijo: ${dias[diaFijo()]} ${fmtF(fijo).slice(0, 5)}</button>` : `<span class="small muted">hoy es el día fijo (${dias[diaFijo()]})</span>`)
      + '<span class="small muted">u otra fecha arriba</span>';
    $$('#p-fechas [data-fecha]').forEach(b => b.onclick = () => ponerFecha(b.dataset.fecha));
  };
  pintarFechas();
  $('#p-fecha').onchange = (e) => { if (!e.target.value) return; ponerFecha(e.target.value); };
  $('#q').oninput = pintarCand;
  $('#b-sug').onclick = () => { st.sel.clear(); for (const c of st.cand) if (c.sugerida) st.sel.set(c.factura_id, c.categoria); pintarCand(); pintarBarra(); };
  $('#b-todas').onclick = () => { for (const c of st.cand) if (!st.sel.has(c.factura_id)) st.sel.set(c.factura_id, c.categoria); pintarCand(); pintarBarra(); };
  $('#b-ning').onclick = () => { st.sel.clear(); pintarCand(); pintarBarra(); };
  pintarManuales();
  await cargarCand();
}

// ---- Detalle de una propuesta (y aprobación del Director) ----
async function vistaLote(el, id) {
  const d = await api('/api/pagos/lotes/' + id);
  const L = d.lote, R = d.resumen;
  ponerMoneda(L.moneda || 'PES');
  const hist = (esDirector() || puede('admin')) ? await api('/api/pagos/analisis?meses=6&soc=' + encodeURIComponent(L.sociedad_ext ? L.cuit_empresa : 'ARGENTINA')).catch(() => null) : null;
  const aprobando = d.puede.resolver;
  const porCat = {};
  for (const it of d.items) (porCat[it.categoria] = porCat[it.categoria] || []).push(it);
  const quien = (e) => esc(persona(e));
  const historialTxt = { crear_propuesta: 'armó la propuesta', editar_propuesta: 'la editó', enviar_a_aprobar: 'la envió al Director', retirar_propuesta: 'la retiró para editarla', resolver: 'la resolvió', marcar_pagado: 'marcó pagos', borrar_propuesta: 'la borró' };

  // Estado de la aprobación (solo Director)
  const ap = { sel: new Set(d.items.map(i => i.id)), coment: {}, general: '' };
  const pgSel = new Set();   // pagos tildados para marcar como pagados (se mantienen al cambiar de pestaña)
  const nombreCats = Object.keys(CAT_PAGO).filter(k => porCat[k]).concat(Object.keys(porCat).filter(k => !CAT_PAGO[k]));
  const colCat = (k) => (CAT_PAGO[k] || CAT_PAGO.gasto)[1];

  // Una línea por factura (dentro del grupo de su proveedor)
  const filaItem = (it) => {
    const sel = ap.sel.has(it.id);
    const decision = it.decision ? `<span class="badge ${it.decision === 'aprobado' ? 'b-ok' : 'b-critica'}">${it.decision === 'aprobado' ? 'Aprobado' : 'Observado'}</span>` : '';
    const pagado = it.pagado_at ? `<span class="badge b-cargada">Pagado ${fmtF(it.pagado_at)}</span>${it.pago_medio || it.pago_ref ? `<small class="muted">${esc(it.pago_medio || '')}${it.pago_ref ? ' · ' + esc(it.pago_ref) : ''}</small>` : ''}${it.comprobante_file_id ? ` <button class="btn-link small link-comp" data-comp="${it.id}" title="${esc(it.comprobante_nombre || '')}">${ICO.doc}Comprobante</button>` : ''}` : '';
    const puedePagar = d.puede.pagar && it.decision === 'aprobado' && !it.pagado_at;
    const vencida = it.fecha_vto && it.fecha_vto < L.fecha_pago;
    return `<div class="fl ${aprobando && !sel ? 'apagada' : ''} ${it.alertas?.some(a => a.grave) ? 'grave' : ''}" data-item="${it.id}">
      ${aprobando ? `<input type="checkbox" data-ap="${it.id}" ${sel ? 'checked' : ''} aria-label="Aprobar">` : puedePagar ? `<input type="checkbox" data-pg="${it.id}" ${pgSel.has(it.id) ? 'checked' : ''} aria-label="Marcar pagado">` : '<span></span>'}
      <div class="fl-info"><div class="fl-l1"><span class="fl-cbte">${esc(it.concepto || '')}</span>${it.proforma ? `<span class="badge b-acc" title="Pago por adelantado sin factura">Proforma</span>${it.factura_id || it.shares_nro_reg ? '<span class="badge b-ok">Factura vinculada</span>' : ''}${it.proforma_file_id ? `<button class="btn-link small" data-prof="${it.id}">Ver proforma</button>` : ''}` : it.shares_nro_reg ? '<span class="badge b-recibida" title="Cargada a mano en Shares: no pasó por la app (sin PDF)">Cargada a mano en Shares</span>' : ''}${it.fecha_vto ? `<span class="fl-vto ${vencida ? 'txt-neg' : ''}">${vencida ? 'venció' : 'vence'} ${fmtF(it.fecha_vto)}</span>` : ''}${it.medio_previsto ? `<span class="fl-medio">${esc(it.medio_previsto)}${it.medio_detalle ? ' · ' + esc(it.medio_detalle) : ''}</span>` : ''}${it.cbu ? `<span class="mono fl-cbu">${esc(it.cbu)}</span>` : ''}${it.factura_id ? `<button class="btn-link small" data-pdf="${it.factura_id}">Ver factura</button>` : ''}</div>
        ${it.alertas?.length || decision || pagado ? `<div class="chips">${chipsAlertas(it.alertas)}${decision}${pagado}</div>` : ''}
        ${it.comentario ? `<div class="small con-ico fl-com">${ICO.chat}${esc(it.comentario)}</div>` : ''}
        ${aprobando ? `<input class="ip-coment" data-com="${it.id}" placeholder="Por qué no lo aprobás (obligatorio)" value="${esc(ap.coment[it.id] || '')}" ${sel ? 'hidden' : ''}>` : ''}</div>
      <div class="fl-monto ${it.importe < 0 ? 'txt-neg' : ''}">${$$m(it.importe)}${L.sociedad_ext && it.moneda === 'USD' && it.importe_original ? `<small class="se-paga-usd">se paga USD ${fmtNum.format(it.importe_original)}</small>` : !esMonLocal(it.moneda) ? `<small>${esc(it.moneda)} ${fmtNum.format(it.importe_original)}</small>` : ''}</div></div>`;
  };
  // Facturas agrupadas por proveedor
  const gruposDe = (its) => {
    const m = new Map();
    for (const it of its) { const k = it.cuit_proveedor || it.proveedor; if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
    return [...m.entries()].map(([k, v]) => ({ k, nombre: v[0].proveedor, items: v, total: v.reduce((a, i) => a + i.importe, 0) })).sort((a, b) => b.total - a.total);
  };
  // Proveedores cerrados por defecto; se abren tocándolos (o solos si tienen algo sin aprobar)
  const abiertos = new Set();
  const puedePagarIt = (it) => d.puede.pagar && it.decision === 'aprobado' && !it.pagado_at;
  const seccion = (k) => {
    const its = porCat[k];
    const tot = its.reduce((a, i) => a + i.importe, 0);
    const selT = its.filter(i => ap.sel.has(i.id)).reduce((a, i) => a + i.importe, 0);
    const grupos = gruposDe(its);
    return `<section class="panel cat-panel" id="cat-${k}" style="--c:${colCat(k)}">
      <div class="cat-cab"><h2>${aprobando ? `<input type="checkbox" data-apcat="${k}" ${its.every(i => ap.sel.has(i.id)) ? 'checked' : ''} aria-label="Aprobar toda la categoría">` : ''}${dotCat(k)}${esc(nomCat(k))}<span class="muted small">${plu(grupos.length, 'proveedor', 'proveedores')} · ${plu(its.length, 'factura', 'facturas')}</span></h2>
        <div class="cat-tot">${aprobando && Math.abs(selT - tot) > .005 ? `<span class="muted small">aprobás ${$$m(selT)} de</span> ` : ''}<b>${$$m(tot)}</b></div></div>
      ${grupos.map(g => {
        const gk = k + '|' + g.k;
        const todos = g.items.every(i => ap.sel.has(i.id)), alguno = g.items.some(i => ap.sel.has(i.id));
        const abierto = abiertos.has(gk) || (aprobando && !todos);
        const uno = g.items.length === 1 ? g.items[0] : null;
        const pagables = g.items.filter(puedePagarIt);
        const nAp = g.items.filter(i => i.decision === 'aprobado').length, nObs = g.items.filter(i => i.decision === 'observado').length, nPag = g.items.filter(i => i.pagado_at).length;
        const estado = !aprobando && (nAp || nObs || nPag) ? `<span class="pg-est">${nPag ? `<span class="badge b-cargada">${nPag === g.items.length ? 'Pagado' : nPag + (nPag === 1 ? ' pagada' : ' pagadas')}</span>` : ''}${nAp && nPag < nAp ? `<span class="badge b-ok">${nAp === g.items.length ? 'Aprobado' : nAp + (nAp === 1 ? ' aprobada' : ' aprobadas')}</span>` : ''}${nObs ? `<span class="badge b-critica">${nObs === g.items.length ? 'Observado' : nObs + (nObs === 1 ? ' observada' : ' observadas')}</span>` : ''}</span>` : '';
        const alerta = g.items.some(i => i.alertas?.length) ? `<span class="badge ${g.items.some(i => i.alertas?.some(a => a.grave)) ? 'b-critica' : 'b-warn'}">con alertas</span>` : '';
        const chk = aprobando ? `<input type="checkbox" data-approv="${esc(g.k)}" data-cat="${k}" ${todos ? 'checked' : ''} aria-label="Aprobar todo ${esc(g.nombre)}">`
          : pagables.length ? `<input type="checkbox" data-pgprov="${esc(gk)}" ${pagables.every(i => pgSel.has(i.id)) ? 'checked' : ''} aria-label="Marcar pagado todo ${esc(g.nombre)}">` : '<span></span>';
        return `<div class="pg ${aprobando && !alguno ? 'apagada' : ''} ${abierto ? 'abierto' : ''}"><div class="pg-cab">${chk}
          <button type="button" class="pg-tog" data-tog="${esc(gk)}" aria-expanded="${abierto}"><span class="pg-chev">›</span><span class="pg-n"><b>${esc(g.nombre)}</b><small>${uno ? esc(uno.concepto || '') + (uno.fecha_vto ? ' · vence ' + fmtF(uno.fecha_vto) : '') : g.items.length + ' facturas'}</small></span>${alerta}${estado}</button>
          <div class="pg-tot">${$$m(g.total)}</div></div>
          ${abierto ? `<div class="pg-items">${g.items.map(filaItem).join('')}</div>` : ''}</div>`;
      }).join('')}</section>`;
  };
  // Tarjetas de arriba: atajos a cada bloque (todo está en la misma página)
  const pestanas = () => `<div class="cat-tabs">
      <button type="button" data-ir="resumen" class="cat-tab" style="--c:var(--ink)"><span class="ct-t">${ICO.chart}Total</span><span class="ct-v">${$$corto(R.total)}</span><span class="ct-s">${plu(R.items, 'pago', 'pagos')}${R.a_pagar?.USD ? ` · USD ${fmtNum.format(R.a_pagar.USD)}` : ''}${aprobando && ap.sel.size < d.items.length ? ` · <b class="txt-neg">${d.items.length - ap.sel.size} sin aprobar</b>` : ''}</span></button>
      ${nombreCats.map(k => { const its = porCat[k]; const tot = its.reduce((a, i) => a + i.importe, 0); const nSel = its.filter(i => ap.sel.has(i.id)).length;
        return `<button type="button" data-ir="${k}" class="cat-tab" style="--c:${colCat(k)}"><span class="ct-t">${dotCat(k)}${esc(nomCat(k))}</span><span class="ct-v">${$$corto(tot)}</span>
          <span class="ct-s">${plu(its.length, 'pago', 'pagos')} · ${R.total ? Math.round(tot / R.total * 100) : 0}%${aprobando && nSel < its.length ? ` · <b class="txt-neg">${its.length - nSel} sin aprobar</b>` : ''}</span></button>`; }).join('')}</div>`;
  // ---- Resumen de la propuesta
  const resumenHtml = () => {
    const sel = (i) => !aprobando || ap.sel.has(i.id);
    const filasCat = nombreCats.map(k => { const its = porCat[k]; const t = its.reduce((a, i) => a + i.importe, 0); const ts = its.filter(sel).reduce((a, i) => a + i.importe, 0);
      return `<tr><td class="nw">${dotCat(k)}<b>${esc(nomCat(k))}</b></td><td class="num">${its.length}</td><td class="num">${$$m(t)}</td><td class="num">${aprobando ? $$m(ts) : (R.total ? Math.round(t / R.total * 100) + '%' : '—')}</td></tr>`; }).join('');
    const provs = gruposDe(d.items).slice(0, 8);
    const maxP = Math.max(...provs.map(p => p.total), 1);
    const hoyIso = new Date().toLocaleDateString('sv-SE');
    const venc = { vencidas: [0, 0], hasta: [0, 0], despues: [0, 0], sin: [0, 0] };
    for (const i of d.items) { const b = !i.fecha_vto ? 'sin' : i.fecha_vto < hoyIso ? 'vencidas' : i.fecha_vto <= L.fecha_pago ? 'hasta' : 'despues'; venc[b][0]++; venc[b][1] += i.importe; }
    const medios = {};
    for (const i of d.items) { const m = i.medio_previsto || 'Sin indicar'; medios[m] = (medios[m] || 0) + i.importe; }
    const previas = (hist?.lotes || []).filter(x => x.id !== L.id && x.estado !== 'enviado').slice(0, 4);
    const promAprob = previas.length ? previas.reduce((a, x) => a + x.aprobado, 0) / previas.length : null;
    const alertas = d.items.filter(i => i.alertas?.length);
    return `<div class="res-grid">
      <section class="panel res-ancho"><div class="panel-titulo"><h2>Por categoría</h2></div><div class="tabla-wrap"><table class="tabla-res"><thead><tr><th>Categoría</th><th class="num">Pagos</th><th class="num">Propuesto</th><th class="num">${aprobando ? 'Aprobando' : '% del total'}</th></tr></thead><tbody>${filasCat}</tbody>
        <tfoot><tr><td><b>Total</b></td><td class="num">${R.items}</td><td class="num"><b>${$$m(R.total)}</b></td><td class="num">${aprobando ? '<b>' + $$m(totalSel()) + '</b>' : '100%'}</td></tr></tfoot></table></div></section>
      <section class="panel"><div class="panel-titulo"><h2>Principales proveedores</h2><span class="muted small">${gruposDe(d.items).length} en total</span></div><div class="panel-pad res-provs">
        ${provs.map(p => `<div class="rp"><div class="rp-n" title="${esc(p.nombre)}">${dotCat(p.items[0].categoria)}<span>${esc(p.nombre)}</span>${p.items.length > 1 ? `<small class="muted">${p.items.length} fact.</small>` : ''}</div><div class="medidor"><i style="width:${(p.total / maxP * 100).toFixed(1)}%;background:${colCat(p.items[0].categoria)}"></i></div><b>${$$corto(p.total)}</b></div>`).join('')}</div></section>
      <div class="res-col">
      <section class="panel"><div class="panel-titulo"><h2>Vencimientos</h2><span class="muted small">pago del ${fmtF(L.fecha_pago)}</span></div><div class="panel-pad res-venc">
        ${[['vencidas', 'Ya vencidas', 'txt-neg'], ['hasta', 'Vencen hasta el día de pago', ''], ['despues', 'Vencen después (se adelantan)', 'txt-warn'], ['sin', 'Sin vencimiento', 'muted']].filter(([k]) => venc[k][0]).map(([k, t, c]) => `<div class="rv"><span class="${c}">${t}</span><span class="muted small">${plu(venc[k][0], 'pago', 'pagos')}</span><b>${$$m(venc[k][1])}</b></div>`).join('')}</div></section>
      <section class="panel"><div class="panel-titulo"><h2>Cómo se paga</h2></div><div class="panel-pad res-venc">
        ${R.a_pagar?.USD ? Object.entries(R.a_pagar).map(([m, v]) => `<div class="rv"><span>${m === 'USD' ? 'En dólares' : 'En ' + esc(nombreMoneda())}</span><span class="muted small">${plu(d.items.filter(i => (i.moneda === 'USD') === (m === 'USD')).length, 'pago', 'pagos')}</span><b>${m === 'USD' ? 'USD ' + fmtNum.format(v) : $$m(v)}</b></div>`).join('') : ''}
        ${Object.entries(medios).sort((a, b) => b[1] - a[1]).map(([m, v]) => `<div class="rv"><span>${esc(m)}</span><span class="muted small">${R.total ? Math.round(v / R.total * 100) : 0}%</span><b>${$$m(v)}</b></div>`).join('')}
        ${alertas.length ? `<div class="rv"><span class="txt-neg">Pagos con alertas</span><span class="muted small">${alertas.length}</span><b>revisalos en su categoría</b></div>` : ''}</div></section>
      </div>
      ${previas.length ? `<section class="panel res-ancho"><div class="panel-titulo"><h2>Comparado con las propuestas anteriores</h2>${promAprob ? `<span class="muted small">Esta propuesta es ${$$corto(R.total)}; el promedio aprobado de las últimas ${previas.length} fue ${$$corto(promAprob)}</span>` : ''}</div>
        <div class="tabla-wrap"><table class="tabla-res"><thead><tr><th>Pago</th><th class="num">Propuesto</th><th class="num">Aprobado</th><th class="num">Observado</th><th>Materia prima / Gastos / Inversión (aprobado)</th></tr></thead><tbody>
        ${previas.map(x => { const mc = (hist.por_mes.find(m => m.mes === String(x.fecha_pago).slice(0, 7)) || {}).por_categoria || {}; return `<tr><td>${fmtF(x.fecha_pago)} <span class="muted small">#${x.id}</span></td><td class="num">${$$corto(x.propuesto)}</td><td class="num">${$$corto(x.aprobado)} <span class="muted small">${x.propuesto ? Math.round(x.aprobado / x.propuesto * 100) : 0}%</span></td><td class="num ${x.observado ? 'txt-neg' : ''}">${x.observado ? $$corto(x.observado) : '—'}</td><td style="width:32%">${barraCategorias(Object.fromEntries(Object.entries(mc).map(([k, v]) => [k, v.aprobado])), x.aprobado)}</td></tr>`; }).join('')}
        </tbody></table></div></section>` : ''}
    </div>`;
  };
  const contenido = () => `<div id="cat-resumen">${resumenHtml()}</div>${nombreCats.map(seccion).join('')}`;
  const totalSel = () => d.items.filter(i => ap.sel.has(i.id)).reduce((a, i) => a + i.importe, 0);

  const acciones = [];
  if (d.puede.editar) acciones.push(`<a class="btn" href="#/propuesta/${L.id}/editar">Editar</a>`);
  if (d.puede.enviar) acciones.push(`<button class="btn btn-acento" id="b-env">${ICO.send}Enviar al Director</button>`);
  if (d.puede.retirar) acciones.push(`<a class="btn" target="_blank" rel="noopener" href="${esc(linkWhatsapp(d))}">${ICO.chat}Avisar por WhatsApp</a><button class="btn" id="b-ret">Retirar para editar</button>`);
  if (d.puede.editar) acciones.push(`<button class="btn btn-rojo" id="b-del">Borrar</button>`);
  if (!esDirector() && R.aprobado) acciones.push(`<button class="btn" id="b-csv">${ICO.doc}Exportar aprobados</button>`);

  el.innerHTML = `${d.aviso_mail ? `<div class="panel panel-pad txt-warn" style="margin-bottom:12px;border-color:var(--warn);display:flex;gap:8px;align-items:center">${ICO.alert}<span>${esc(d.aviso_mail)}</span></div>` : ''}<div class="encabezado"><div><div class="acciones" style="margin-bottom:6px"><a class="btn btn-ghost btn-chico" href="#/propuestas">${ICO.back}${esDirector() ? 'Aprobar pagos' : 'Propuestas'}</a></div>
      <h1>${esc(L.empresa || fmtCuit(L.cuit_empresa))} · ${esc(fechaLarga(L.fecha_pago))}</h1>
      <p>${badgeLote(L.estado)} &nbsp;Propuesta #${L.id} · armada por ${quien(L.creado_por)}${L.enviado_at ? ` · enviada ${fmtFH(L.enviado_at)}` : ''}${L.resuelto_at ? ` · resuelta por ${L.resuelto_nombre ? esc(L.resuelto_nombre) : quien(L.resuelto_por)} ${fmtFH(L.resuelto_at)}` : ''}</p></div>
      ${acciones.length ? `<div class="acciones">${acciones.join('')}</div>` : ''}</div>
    ${L.nota ? `<div class="panel panel-pad" style="margin-bottom:16px"><b>Nota:</b> ${esc(L.nota)}</div>` : ''}
    ${L.comentario_director ? `<div class="panel panel-pad" style="margin-bottom:16px"><b>Comentario del Director:</b> ${esc(L.comentario_director)}</div>` : ''}
    ${R.alertas_graves ? `<div class="panel panel-pad txt-neg" style="margin-bottom:12px"><b>${plu(R.alertas_graves, 'pago', 'pagos')} con alerta.</b> Revisalos en su categoría antes de aprobar.</div>` : ''}
    <div id="tabs-cat">${pestanas()}</div>
    ${['aprobado', 'parcial', 'cerrado', 'rechazado'].includes(L.estado) ? `<div class="kpis"><div class="kpi ok"><div class="et">Aprobado</div><div class="val">${$$corto(R.aprobado)}</div></div><div class="kpi ${R.observado ? 'alerta' : ''}"><div class="et">Observado</div><div class="val">${$$corto(R.observado)}</div></div><div class="kpi"><div class="et">Pagado</div><div class="val">${$$corto(R.pagado)}</div><div class="sub">${R.aprobado - R.pagado > 0.009 ? `falta ${$$m(R.aprobado - R.pagado)}` : 'completo'}</div></div></div>` : ''}
    ${aprobando ? '<p class="muted">Tildá lo que aprobás. Lo que destildes queda <b>observado</b> y se devuelve al área de Pagos con tu comentario (obligatorio). </p>' : ''}
    <div id="secs">${contenido()}</div>
    ${aprobando ? `<div class="barra-acciones" id="barra-ap"></div>` : ''}
    ${d.puede.pagar && d.items.some(i => i.decision === 'aprobado' && !i.pagado_at) ? `<div class="barra-acciones"><div class="principal small muted">Seleccioná los pagos realizados y marcalos como pagados.</div><button class="btn btn-chico" id="b-pg-todos">Tildar todos</button><button class="btn btn-negro" id="b-pagar">${ICO.check}Marcar pagados</button></div>` : ''}
    ${firmaDirector(L, d, R)}
    <div class="panel" style="margin-top:16px"><div class="panel-titulo"><h2>Historial</h2></div><div class="panel-pad"><ul class="hist">${d.historial.map(h => `<li><span class="small mono muted">${fmtFH(h.ts)}</span> <b>${quien(h.usuario)}</b> ${esc(historialTxt[h.accion] || h.accion)}${h.accion === 'resolver' && h.valor_nuevo ? (() => { const v = safeParse(h.valor_nuevo); return v ? ` · ${v.aprobados} de ${v.de} aprobados (${$$m(v.total_aprobado)})` : ''; })() : ''}</li>`).join('') || '<li class="muted">Sin movimientos.</li>'}</ul></div></div>`;

  // PDFs
  $$('[data-pdf]', el).forEach(b => b.onclick = () => abrirPdfFactura(b.dataset.pdf));
  $$('[data-comp]', el).forEach(b => b.onclick = () => bajarComprobante(b.dataset.comp));
  $$('[data-prof]', el).forEach(b => b.onclick = () => bajarComprobante(b.dataset.prof, 'proforma'));

  // Aprobación
  const pintarBarraAp = () => {
    const n = ap.sel.size, tot = totalSel();
    if (!$('#b-resolver')) {
      $('#barra-ap').innerHTML = `<div class="principal"><div id="ap-tot"></div><input id="ap-gral" placeholder="Comentario general (opcional)" style="margin-top:6px"></div><button class="btn btn-grande" id="b-resolver"></button>`;
      $('#ap-gral').oninput = (e) => { ap.general = e.target.value; };
      $('#b-resolver').onclick = () => resolver();
    }
    const obsCat = nombreCats.map(k => [k, porCat[k].filter(i => !ap.sel.has(i.id)).length]).filter(x => x[1]).map(([k, c]) => `${c} en ${nomCat(k)}`).join(', ');
    $('#ap-tot').innerHTML = `<div class="small muted">Aprobás ${n} de ${plu(d.items.length, 'pago', 'pagos')}${obsCat ? ` · <b class="txt-neg">sin aprobar: ${esc(obsCat)}</b>` : ''}</div><div style="font:800 22px var(--display)">${$$m(tot)} <span class="small muted" style="font-weight:500">de ${$$m(R.total)}</span></div>`;
    const br = $('#b-resolver');
    br.className = `btn ${n ? 'btn-acento' : 'btn-rojo'} btn-grande`;
    br.innerHTML = n ? `${ICO.check}${n === d.items.length ? 'Aprobar todo' : 'Aprobar seleccionados'}` : 'Observar todo';
  };
  const resolver = () => conBoton($('#b-resolver'), async () => {
      const sinCom = d.items.filter(i => !ap.sel.has(i.id) && !String(ap.coment[i.id] || ap.general || '').trim());
      if (sinCom.length) { const c = $(`[data-com="${sinCom[0].id}"]`); c?.focus(); c?.scrollIntoView({ block: 'center' }); throw new Error(`Escribí por qué no aprobás el pago a ${sinCom[0].proveedor}.`); }
      const graves = d.items.filter(i => ap.sel.has(i.id) && i.alertas?.some(a => a.grave));
      const msg = `¿Confirmás?\n\nAprobás ${plu(ap.sel.size, 'pago', 'pagos')} por ${$$m(totalSel())}${ap.sel.size < d.items.length ? ` y observás ${d.items.length - ap.sel.size}` : ''}.` + (graves.length ? `\n\nAtención: ${graves.length} de los aprobados tienen alerta de ${L.cuenta_banco || 'CBU'}.` : '');
      if (!await confirmar(msg)) return;
      const r = await api(`/api/pagos/lotes/${L.id}/resolver`, { method: 'POST', body: { aprobados: [...ap.sel], comentarios: ap.coment, comentario: ap.general.trim(), app_url: appUrl() } });
      toast(r.aviso || 'Propuesta resuelta. Se envía el aviso por correo.', !!r.aviso);
      router();
    });
  const conectarAp = () => {
    $$('[data-ap]', el).forEach(c => c.onchange = () => {
      const iid = Number(c.dataset.ap);
      if (c.checked) ap.sel.add(iid); else ap.sel.delete(iid);
      repintarAp(iid);
    });
    $$('[data-apcat]', el).forEach(c => c.onchange = () => { for (const it of porCat[c.dataset.apcat]) c.checked ? ap.sel.add(it.id) : ap.sel.delete(it.id); repintarAp(); });
    $$('[data-approv]', el).forEach(c => c.onchange = () => { for (const it of porCat[c.dataset.cat].filter(i => (i.cuit_proveedor || i.proveedor) === c.dataset.approv)) c.checked ? ap.sel.add(it.id) : ap.sel.delete(it.id); repintarAp(); });
    $$('[data-com]', el).forEach(i => i.oninput = () => { ap.coment[i.dataset.com] = i.value; });
  };
  const conectarPg = () => {
    $$('[data-pg]', el).forEach(c => c.onchange = () => { const i = Number(c.dataset.pg); c.checked ? pgSel.add(i) : pgSel.delete(i); repintarAp(); });
    $$('[data-pgprov]', el).forEach(c => c.onchange = () => { const v = c.dataset.pgprov, k = v.split('|')[0], gk = v.slice(v.indexOf('|') + 1);
      for (const it of porCat[k].filter(i => (i.cuit_proveedor || i.proveedor) === gk && puedePagarIt(i))) c.checked ? pgSel.add(it.id) : pgSel.delete(it.id); repintarAp(); });
  };
  const conectarTabs = () => {
    conectarPg();
    $$('[data-ir]', el).forEach(b => b.onclick = () => { const t = $('#cat-' + b.dataset.ir); if (t) window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 70, behavior: 'smooth' }); });
    $$('[data-tog]', el).forEach(b => b.onclick = () => { const gk = b.dataset.tog; abiertos.has(gk) ? abiertos.delete(gk) : abiertos.add(gk); repintarAp(); });
  };
  const repintarAp = (foco) => {
    const y = window.scrollY;
    $('#tabs-cat').innerHTML = pestanas();
    $('#secs').innerHTML = contenido();
    window.scrollTo(0, y);
    conectarTabs();
    $$('[data-pdf]', el).forEach(b => b.onclick = () => abrirPdfFactura(b.dataset.pdf));
  $$('[data-comp]', el).forEach(b => b.onclick = () => bajarComprobante(b.dataset.comp));
  $$('[data-prof]', el).forEach(b => b.onclick = () => bajarComprobante(b.dataset.prof, 'proforma'));
    if (aprobando) { conectarAp(); pintarBarraAp(); }
    if (foco && !ap.sel.has(foco)) $(`[data-com="${foco}"]`)?.focus();
  };
  conectarTabs();
  if (aprobando) { conectarAp(); pintarBarraAp(); }

  // Acciones de Pili
  const b = (sel, fn) => { const x = $(sel, el); if (x) x.onclick = () => conBoton(x, fn); };
  b('#b-env', async () => {
    const medios = await pasoMediosPago(d);
    if (!medios) return;
    const e = await api(`/api/pagos/lotes/${L.id}/enviar`, { method: 'POST', body: { app_url: appUrl(), medios } });
    await router(); modalAvisoEnviado(e, e.aviso);
  });
  b('#b-ret', async () => { if (!await confirmar('¿Retirar la propuesta? Vuelve a borrador y el Director deja de verla hasta que la reenvíes.')) return; await api(`/api/pagos/lotes/${L.id}/retirar`, { method: 'POST' }); toast('Propuesta retirada'); location.hash = `#/propuesta/${L.id}/editar`; });
  b('#b-del', async () => { if (!await confirmar('¿Borrar este borrador?')) return; await api(`/api/pagos/lotes/${L.id}`, { method: 'DELETE' }); toast('Borrador eliminado'); location.hash = '#/propuestas'; });
  const csv = $('#b-csv', el);
  if (csv) csv.onclick = () => descargarCsv(`pagos_aprobados_${L.id}_${L.fecha_pago}.csv`, [
    ['Propuesta', 'Sociedad', 'Fecha de pago', 'Categoría', L.sociedad_ext ? 'Identificador fiscal' : 'CUIT', 'Proveedor', 'Concepto', 'Vencimiento', L.cuenta_banco || 'CBU', 'Alias', 'Importe ' + (S.simbolo || '$'), 'Moneda', 'Importe original', 'Estado', 'Medio previsto', 'Detalle medio', 'Pagado', 'Medio', 'Referencia', 'Factura ID'],
    ...d.items.filter(i => i.decision === 'aprobado').map(i => [L.id, L.empresa || L.cuit_empresa, L.fecha_pago, nomCat(i.categoria), i.cuit_proveedor || '', i.proveedor, i.concepto || '', i.fecha_vto || '', i.cbu || '', i.alias || '',
      String(i.importe).replace('.', ','), i.moneda || 'PES', String(i.importe_original ?? '').replace('.', ','), i.pagado_at ? 'Pagado' : 'Por pagar', i.medio_previsto || '', i.medio_detalle || '', i.pagado_at || '', i.pago_medio || '', i.pago_ref || '', i.factura_id || '']),
  ]);
  const pt = $('#b-pg-todos', el);
  if (pt) pt.onclick = () => { for (const i of d.items) if (puedePagarIt(i)) pgSel.add(i.id); repintarAp(); toast(`${plu(pgSel.size, 'pago seleccionado', 'pagos seleccionados')}`); };
  const pg = $('#b-pagar', el);
  if (pg) pg.onclick = () => {
    const ids = [...pgSel];
    if (!ids.length) return toast('Seleccioná los pagos realizados.', true);
    const tot = d.items.filter(i => ids.includes(i.id)).reduce((a, i) => a + i.importe, 0);
    modal(`<h2>Marcar ${plu(ids.length, 'pago como pagado', 'pagos como pagados')}</h2><p class="muted">Total ${$$m(tot)}</p><form id="f-pg">
      <div class="fila"><div class="campo"><label>Fecha</label><input type="date" name="fecha" value="${new Date().toLocaleDateString('sv-SE')}" required></div>
      <div class="campo"><label>Medio</label><select name="medio"><option value="">El previsto en cada pago</option>${MEDIOS_PAGO.map(m => `<option>${m}</option>`).join('')}</select></div></div>
      <div class="campo"><label>Referencia (opcional)</label><input name="referencia" placeholder="Nº de OP, transferencia o cheque"></div>
      <button class="btn btn-negro" type="submit">${ICO.check}Confirmar</button></form>`, {
      alMontar: (m, cerrar) => { $('#f-pg', m).onsubmit = (e) => { e.preventDefault(); conBoton($('button', e.target), async () => { await api(`/api/pagos/lotes/${L.id}/pagar`, { method: 'POST', body: { ...Object.fromEntries(new FormData(e.target)), items: ids } }); cerrar(); toast('Pagos registrados'); router(); }); }; },
    });
  };
}
const safeParse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// ---- Guía para el Director ----
// ---- Análisis de pagos: lo propuesto, aprobado, observado y pagado por mes, categoría y proveedor ----
async function vistaAnalisisPagos(el) {
  let meses = Number(sessionStorage.getItem('anp_meses')) || 6;
  const pintar = async () => {
    const a = await api('/api/pagos/analisis?meses=' + meses);
    const T = a.total, pct = (x, y) => (y ? Math.round(x / y * 100) : 0);
    const resueltas = a.lotes.filter(l => l.horas_resolucion != null);
    const horas = resueltas.length ? resueltas.reduce((s, l) => s + l.horas_resolucion, 0) / resueltas.length : null;
    const maxMes = Math.max(...a.por_mes.map(m => m.propuesto), 1);
    const nomMes = (k) => new Date(k + '-15T12:00:00').toLocaleDateString('es-AR', { month: 'short', year: '2-digit' }).replace('.', '');
    const cats = Object.keys(CAT_PAGO);
    el.innerHTML = `<div class="encabezado"><div><h1>Análisis de pagos</h1><p>Lo que se propuso, se aprobó, se observó y se pagó en las propuestas enviadas.</p></div>
      <div class="seg" id="seg-meses">${[3, 6, 12].map(m => `<button data-m="${m}" class="${m === meses ? 'on' : ''}">${m} meses</button>`).join('')}</div></div>
      <div class="kpis">
        <div class="kpi"><div class="et">Propuesto</div><div class="val">${$$corto(T.propuesto)}</div><div class="sub">${plu(T.n, 'pago', 'pagos')} en ${plu(a.lotes.length, 'propuesta', 'propuestas')}</div></div>
        <div class="kpi ok"><div class="et">Aprobado</div><div class="val">${$$corto(T.aprobado)}</div><div class="sub">${pct(T.aprobado, T.propuesto)}% de lo propuesto · ${plu(T.n_aprobado, 'pago', 'pagos')}</div></div>
        <div class="kpi ${T.observado ? 'alerta' : ''}"><div class="et">Observado</div><div class="val">${$$corto(T.observado)}</div><div class="sub">${pct(T.observado, T.propuesto)}% · ${plu(T.n_observado, 'pago', 'pagos')}</div></div>
        <div class="kpi"><div class="et">Pagado</div><div class="val">${$$corto(T.pagado)}</div><div class="sub">${pct(T.pagado, T.aprobado)}% de lo aprobado${T.en_aprobacion ? ' · ' + $$corto(T.en_aprobacion) + ' esperando aprobación' : ''}</div></div>
        <div class="kpi"><div class="et">Tiempo de aprobación</div><div class="val">${horas == null ? '—' : horas < 24 ? Math.round(horas) + ' h' : (horas / 24).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' días'}</div><div class="sub">promedio entre el envío y la respuesta</div></div>
      </div>
      <section class="panel" style="margin-bottom:16px"><div class="panel-titulo"><h2>Por mes</h2><div class="leyenda small"><span><i style="background:var(--pos)"></i>Aprobado</span><span><i style="background:var(--neg)"></i>Observado</span><span><i style="background:var(--line-strong)"></i>Esperando aprobación</span></div></div>
        <div class="panel-pad"><div class="barras-mes">${a.por_mes.map(m => `<div class="bm" title="${esc(nomMes(m.mes))}: propuesto ${esc($$m(m.propuesto))}">
          <div class="bm-val">${m.propuesto ? $$corto(m.propuesto) : ''}</div>
          <div class="bm-col" style="height:${(m.propuesto / maxMes * 100).toFixed(1)}%">${[['aprobado', 'var(--pos)'], ['observado', 'var(--neg)'], ['en_aprobacion', 'var(--line-strong)']].map(([k, c]) => m[k] ? `<i style="flex:${m[k]};background:${c}"></i>` : '').join('')}</div>
          <div class="bm-mes">${esc(nomMes(m.mes))}</div></div>`).join('')}</div></div></section>
      <div class="res-grid">
        <section class="panel"><div class="panel-titulo"><h2>Por categoría</h2></div><div class="tabla-wrap"><table class="tabla-res"><thead><tr><th>Categoría</th><th class="num">Propuesto</th><th class="num">Aprobado</th><th class="num">Observado</th></tr></thead><tbody>
          ${cats.filter(k => a.por_categoria[k]).map(k => { const c = a.por_categoria[k]; return `<tr><td>${dotCat(k)}<b>${esc(nomCat(k))}</b></td><td class="num">${$$corto(c.propuesto)}</td><td class="num">${$$corto(c.aprobado)} <span class="muted small">${pct(c.aprobado, c.propuesto)}%</span></td><td class="num ${c.observado ? 'txt-neg' : ''}">${c.observado ? $$corto(c.observado) : '—'}</td></tr>`; }).join('') || '<tr><td colspan="4" class="vacio">Sin datos</td></tr>'}
          </tbody></table></div>
          <div class="panel-pad"><div class="small muted" style="margin-bottom:6px">Aprobado por mes y categoría</div>${a.por_mes.map(m => `<div class="rp-mes"><span class="small">${esc(nomMes(m.mes))}</span>${barraCategorias(Object.fromEntries(Object.entries(m.por_categoria).map(([k, v]) => [k, v.aprobado])), m.aprobado)}<b class="small">${m.aprobado ? $$corto(m.aprobado) : '—'}</b></div>`).join('')}</div></section>
        <section class="panel"><div class="panel-titulo"><h2>Proveedores con más pagos aprobados</h2></div><div class="tabla-wrap"><table class="tabla-res"><thead><tr><th>Proveedor</th><th class="num">Aprobado</th><th class="num">Observado</th></tr></thead><tbody>
          ${a.proveedores.map(p => `<tr><td>${dotCat(p.categoria)}${esc(p.proveedor)} <span class="muted small">${plu(p.n, 'pago', 'pagos')}</span></td><td class="num">${$$corto(p.aprobado)}</td><td class="num ${p.observado ? 'txt-neg' : ''}">${p.observado ? $$corto(p.observado) : '—'}</td></tr>`).join('') || '<tr><td colspan="3" class="vacio">Sin datos</td></tr>'}
          </tbody></table></div></section>
        <section class="panel res-ancho"><div class="panel-titulo"><h2>Propuestas</h2></div><div class="tabla-wrap"><table class="tabla-res"><thead><tr><th>Pago</th><th>Sociedad</th><th>Estado</th><th class="num">Propuesto</th><th class="num">Aprobado</th><th class="num">Observado</th><th class="num">Pagado</th><th class="num">Respuesta</th></tr></thead><tbody>
          ${a.lotes.map(l => `<tr class="click" data-l="${l.id}"><td>${fmtF(l.fecha_pago)} <span class="muted small">#${l.id}</span></td><td>${esc(l.empresa || '')}</td><td>${badgeLote(l.estado)}</td><td class="num">${$$corto(l.propuesto)}</td><td class="num">${l.aprobado ? $$corto(l.aprobado) + ` <span class="muted small">${pct(l.aprobado, l.propuesto)}%</span>` : '—'}</td><td class="num ${l.observado ? 'txt-neg' : ''}">${l.observado ? $$corto(l.observado) : '—'}</td><td class="num">${l.pagado ? $$corto(l.pagado) : '—'}</td><td class="num muted">${l.horas_resolucion == null ? '—' : l.horas_resolucion < 24 ? Math.round(l.horas_resolucion) + ' h' : Math.round(l.horas_resolucion / 24) + ' d'}</td></tr>`).join('') || '<tr><td colspan="8" class="vacio">Todavía no hay propuestas enviadas en este período.</td></tr>'}
          </tbody></table></div></section>
        <section class="panel res-ancho"><div class="panel-titulo"><h2>Pagos observados</h2><span class="muted small">los últimos ${a.observados.length}</span></div><div class="tabla-wrap"><table class="tabla-res"><thead><tr><th>Pago</th><th>Proveedor</th><th>Comprobante</th><th class="num">Importe</th><th>Motivo</th></tr></thead><tbody>
          ${a.observados.map(o => `<tr class="click" data-l="${o.lote_id}"><td>${fmtF(o.fecha_pago)}</td><td>${dotCat(o.categoria)}${esc(o.proveedor)}</td><td class="mono small">${esc(o.concepto || '')}</td><td class="num">${$$m(o.importe)}</td><td>${esc(o.comentario || '—')}</td></tr>`).join('') || '<tr><td colspan="5" class="vacio">No hubo pagos observados en este período.</td></tr>'}
          </tbody></table></div></section>
      </div>`;
    $$('#seg-meses button', el).forEach(b => b.onclick = () => { meses = Number(b.dataset.m); sessionStorage.setItem('anp_meses', meses); pintar().catch(e => toast(e.message, true)); });
    $$('[data-l]', el).forEach(tr => tr.onclick = () => { location.hash = '#/pago/' + tr.dataset.l; });
  };
  await pintar();
}

function guiaDirector(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Cómo aprobar pagos</h1><p>Tres pasos, desde el celular o la computadora.</p></div></div>
    <div class="panel panel-pad guia-txt">
      <p><b>1. Recibís un aviso</b> (correo o WhatsApp) sin importes, solo con el enlace. Por seguridad, los pagos se aprueban únicamente dentro de la app.</p>
      <p><b>2. Abrí la propuesta.</b> En la parte superior se muestra el total y su apertura en <b>Gastos</b>, <b>Inversión</b> y <b>Materia prima</b>. Debajo, cada pago agrupado por categoría, con su vencimiento y su factura (“Ver factura”).</p>
      <p><b>3. Tildá lo que aprobás</b> y presioná “Aprobar seleccionados”. Lo que no selecciones queda observado: indicá el motivo y se devuelve al área de Pagos. Lo observado se puede volver a proponer más adelante.</p>
      <p class="muted">Una vez aprobada, el área de Pagos realiza y registra los pagos; su estado se ve en la misma propuesta.</p>
      <p class="muted">Solo se muestran las propuestas enviadas y las facturas incluidas en ellas.</p></div>
    <div style="margin-top:16px">${bloqueInstalar()}</div>`;
  montarInstalar(el);
}

// ---- Admin: categoría de pago por cuenta ----
async function adminCategorias(el) {
  const r = await api('/api/pagos/cuentas');
  let q = '';
  el.innerHTML = `<p class="muted">Cada cuenta del plan define si el pago es <b>Gastos</b>, <b>Inversión</b> o <b>Materia prima</b> en la aprobación del Director. Si no la elegís, se sugiere por el nombre de la cuenta (ej. “Rodados” → Inversión, “Materias primas” → Materia prima). En cada propuesta se puede cambiar factura por factura.</p>
    <div class="acciones" style="margin-bottom:12px"><input id="qc" placeholder="Filtrar cuentas…" style="max-width:260px">
      <select id="bulk-cat" style="max-width:200px"><option value="">Automática</option>${Object.entries(CAT_PAGO).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select>
      <button class="btn btn-negro" id="b-bulk">Aplicar a las filtradas</button></div>
    <div class="tabla-wrap" style="max-height:60vh"><table><thead><tr><th>Código</th><th>Denominación</th><th>Categoría de pago</th></tr></thead><tbody id="tbcat"></tbody></table></div>`;
  const pintar = () => {
    const fs = r.cuentas.filter(c => !q || `${c.codigo_concepto} ${c.denominacion}`.toLowerCase().includes(q));
    $('#tbcat', el).innerHTML = fs.map(c => `<tr><td class="mono">${c.codigo_concepto}</td><td>${esc(c.denominacion)}${c.usable_gasto ? '' : ' <span class="muted small">(no usable)</span>'}</td>
      <td><select data-ccat="${c.codigo_concepto}" style="max-width:240px"><option value="" ${c.categoria ? '' : 'selected'}>Automática (${esc(nomCat(c.sugerida))})</option>${Object.entries(CAT_PAGO).map(([k, v]) => `<option value="${k}" ${c.categoria === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Sin cuentas.</td></tr>';
    $$('[data-ccat]', el).forEach(s => s.onchange = () => api('/api/pagos/cuentas', { method: 'PUT', body: { codigos: [Number(s.dataset.ccat)], categoria: s.value || null } })
      .then(() => { const c = r.cuentas.find(x => String(x.codigo_concepto) === s.dataset.ccat); c.categoria = s.value || null; toast('Guardado'); }).catch(e => toast(e.message, true)));
    pintar.filtradas = fs;
  };
  $('#qc', el).oninput = (e) => { q = e.target.value.trim().toLowerCase(); pintar(); };
  $('#b-bulk', el).onclick = async () => {
    const fs = pintar.filtradas || [];
    const cat = $('#bulk-cat', el).value;
    if (!fs.length) return toast('No hay cuentas filtradas.', true);
    if (!await confirmar(`¿Poner ${plu(fs.length, 'cuenta', 'cuentas')} en “${cat ? nomCat(cat) : 'Automática'}”?`)) return;
    conBoton($('#b-bulk', el), async () => { await api('/api/pagos/cuentas', { method: 'PUT', body: { codigos: fs.map(c => c.codigo_concepto), categoria: cat || null } }); fs.forEach(c => { c.categoria = cat || null; }); pintar(); toast('Listo'); });
  };
  pintar();
}

// ---------------------------------------------------------------------------
//  Análisis de compras
// ---------------------------------------------------------------------------
async function vistaAnalisis(el) {
  const mesHoy = new Date().toLocaleDateString('sv-SE').slice(0, 7);
  let desde = sessionStorage.getItem('an_desde') || mesHoy, hasta = sessionStorage.getItem('an_hasta') || mesHoy;
  let vista = sessionStorage.getItem('an_vista') || 'cuenta', soloOk = sessionStorage.getItem('an_solo') === 'ok', medida = sessionStorage.getItem('an_medida') || 'neto';
  el.innerHTML = `<div class="encabezado"><div><h1>Análisis de compras</h1><p>Compras según las facturas recibidas en el sistema, en ${esc(nombreMoneda())}. Las notas de crédito restan.</p></div>
    <div class="acciones"><button class="btn" id="b-csv">${ICO.doc}Exportar CSV</button></div></div>
    <div class="panel"><div class="filtros">
      <div class="campo"><label for="an-d">Desde</label><input type="month" id="an-d" value="${desde}"></div>
      <div class="campo"><label for="an-h">Hasta</label><input type="month" id="an-h" value="${hasta}"></div>
      <div class="campo"><label for="an-m">Importe</label><select id="an-m"><option value="neto" ${medida === 'neto' ? 'selected' : ''}>Neto (sin IVA ni percepciones)</option><option value="total" ${medida === 'total' ? 'selected' : ''}>Total con IVA</option></select></div>
      <div class="campo"><label for="an-s">Facturas</label><select id="an-s"><option value="">Todas menos rechazadas</option><option value="ok" ${soloOk ? 'selected' : ''}>Solo listas o cargadas</option></select></div>
      <div class="campo"><label>&nbsp;</label><div class="acciones"><button class="btn btn-chico" data-p="mes">Este mes</button><button class="btn btn-chico" data-p="ant">Mes pasado</button><button class="btn btn-chico" data-p="3m">Últimos 3</button><button class="btn btn-chico" data-p="anio">Este año</button></div></div>
    </div></div>
    <div id="an-cuerpo" style="margin-top:16px"><div class="vacio"><span class="cargando"></span></div></div>`;
  let datos = null;
  const pintar = () => {
    const filas = datos.filas.filter(f => f.mes >= desde && f.mes <= hasta);
    const ant = datos.filas.filter(f => f.mes === datos.mes_anterior);
    const v = (f) => f[medida];
    const tot = filas.reduce((a, f) => a + v(f), 0), totAnt = ant.reduce((a, f) => a + v(f), 0);
    const nMeses = ultimosMeses(24, hasta).filter(m => m >= desde).length || 1;
    const sinCuenta = filas.filter(f => !f.cuenta), sinCuentaT = sinCuenta.reduce((a, f) => a + v(f), 0);
    const agrupar = (key, et, d, href) => {
      const g = new Map();
      filas.forEach(f => { const k = key(f); const x = g.get(k) || { t: et(f), d: d(f), v: 0, n: 0, href: href(f) }; x.v += v(f); x.n++; g.set(k, x); });
      return [...g.values()].map(x => ({ ...x, extra: `${x.n} comp.` })).sort((a, b) => b.v - a.v);
    };
    const grupos = {
      cuenta: agrupar(f => f.cuenta || '-', f => f.cuenta ? `${f.cuenta} · ${f.cuenta_den || nombreCuenta(f.cuenta) || 'Sin nombre'}` : 'Sin cuenta asignada', () => '', () => null),
      proveedor: agrupar(f => f.cuit || f.proveedor, f => f.proveedor, f => fmtCuit(f.cuit), f => f.cuit ? '#/proveedor/' + f.cuit : null),
      local: agrupar(f => f.local || '-', f => f.local || 'Sin local detectado', () => '', () => null),
    };
    const meses = ultimosMeses(Math.min(24, Math.max(6, nMeses)), hasta);
    const porMes = {}; datos.filas.forEach(f => { porMes[f.mes] = (porMes[f.mes] || 0) + v(f); });
    const varPct = totAnt && desde === hasta ? Math.round(100 * (tot - totAnt) / Math.abs(totAnt)) : null;
    $('#an-cuerpo').innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="et">Comprado ${desde === hasta ? 'en ' + fmtMes(desde, true) : 'en el período'}</div><div class="val">${$$corto(tot)}</div><div class="sub">${medida === 'neto' ? 'neto' : 'con IVA'}${varPct !== null ? ` · <b class="${varPct > 0 ? 'txt-neg' : 'txt-pos'}">${varPct > 0 ? '+' : ''}${varPct}%</b> vs ${fmtMes(datos.mes_anterior, true)}` : ''}</div></div>
        <div class="kpi"><div class="et">Comprobantes</div><div class="val">${filas.length}</div><div class="sub">${new Set(filas.map(f => f.cuit)).size} proveedores</div></div>
        <div class="kpi"><div class="et">Promedio mensual</div><div class="val">${$$corto(tot / nMeses)}</div><div class="sub">${plu(nMeses, 'mes', 'meses')}</div></div>
        <div class="kpi ${sinCuenta.length ? 'alerta' : ''}"><div class="et">Sin cuenta asignada</div><div class="val">${$$corto(sinCuentaT)}</div><div class="sub">${plu(sinCuenta.length, 'comprobante', 'comprobantes')} por revisar</div></div>
      </div>
      <div class="panel"><div class="panel-titulo"><h2>Evolución mensual</h2><span class="ayuda">${medida === 'neto' ? 'neto' : 'con IVA'} · en ${esc(nombreMoneda())}</span></div>
        <div class="panel-pad">${barras(meses.map(m => ({ et: fmtMes(m), v: porMes[m] || 0, sub: fmtMes(m, true), act: m >= desde && m <= hasta })))}</div></div>
      <div class="panel"><div class="panel-titulo"><div class="seg" style="margin:0" id="an-v">${[['cuenta', 'Por cuenta'], ['proveedor', 'Por proveedor'], ['local', 'Por local']].map(([k, t]) => `<button data-v="${k}" class="${vista === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <span class="ayuda">${vista === 'local' ? 'el local surge del detalle de la factura' : vista === 'proveedor' ? 'seleccioná uno para ver su ficha' : ''}</span></div>
        <div id="an-rank">${ranking(grupos[vista], { total: tot, limite: 15 })}</div></div>`;
    $$('#an-v button').forEach(b => b.onclick = () => { vista = b.dataset.v; sessionStorage.setItem('an_vista', vista); pintar(); });
    conectarRanking($('#an-cuerpo'));
    pintar.filas = filas;
  };
  const cargar = async () => {
    if (desde > hasta) [desde, hasta] = [hasta, desde];
    sessionStorage.setItem('an_desde', desde); sessionStorage.setItem('an_hasta', hasta);
    $('#an-d').value = desde; $('#an-h').value = hasta;
    $('#an-cuerpo').innerHTML = '<div class="vacio"><span class="cargando"></span></div>';
    // Trae hasta 12 meses antes para el gráfico de evolución
    const desdeGraf = ultimosMeses(Math.max(6, ultimosMeses(24, hasta).filter(m => m >= desde).length), hasta)[0];
    datos = await api(`/api/analisis?desde=${desdeGraf < desde ? desdeGraf : desde}&hasta=${hasta}${soloOk ? '&solo=ok' : ''}`);
    // el Worker compara contra el mes anterior al "desde" pedido: lo recalculamos sobre el "desde" elegido
    const [y, m] = desde.split('-').map(Number);
    datos.mes_anterior = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    pintar();
  };
  $('#an-d').onchange = (e) => { desde = e.target.value || mesHoy; cargar(); };
  $('#an-h').onchange = (e) => { hasta = e.target.value || mesHoy; cargar(); };
  $('#an-m').onchange = (e) => { medida = e.target.value; sessionStorage.setItem('an_medida', medida); pintar(); };
  $('#an-s').onchange = (e) => { soloOk = e.target.value === 'ok'; sessionStorage.setItem('an_solo', soloOk ? 'ok' : ''); cargar(); };
  $$('[data-p]', el).forEach(b => b.onclick = () => {
    const ms = ultimosMeses(13, mesHoy);
    if (b.dataset.p === 'mes') desde = hasta = mesHoy;
    if (b.dataset.p === 'ant') desde = hasta = ms[11];
    if (b.dataset.p === '3m') { desde = ms[10]; hasta = mesHoy; }
    if (b.dataset.p === 'anio') { desde = mesHoy.slice(0, 4) + '-01'; hasta = mesHoy; }
    cargar();
  });
  $('#b-csv').onclick = () => descargarCsv(`analisis_compras_${desde}_${hasta}.csv`, [
    ['ID', 'Mes', esExt() ? 'Identificador fiscal' : 'CUIT', 'Proveedor', 'Cuenta', 'Denominación', 'Local', 'Neto', 'Total', 'Estado', 'En USD'],
    ...(pintar.filas || []).map(f => [f.id, f.mes, f.cuit, f.proveedor, f.cuenta || '', f.cuenta_den || '', f.local || '', String(f.neto).replace('.', ','), String(f.total).replace('.', ','), ESTADOS[f.estado] || f.estado, f.usd ? 'sí' : '']),
  ]);
  await cargar();
}

// ---------------------------------------------------------------------------
//  Guía de uso + bienvenida la primera vez
// ---------------------------------------------------------------------------
const PASOS_GUIA = [
  ['mail', 'Recepción por correo', 'El proveedor envía la factura a la casilla. Cada 15 minutos el sistema la archiva en Drive y la incorpora a la cola. También puede cargarse manualmente con “Subir factura”.'],
  ['sparkle', 'Lectura automática', 'El lector utiliza el QR de ARCA y la configuración del proveedor. Para proveedores nuevos aplica reglas generales o Gemini; si ARCA valida la factura y los importes cierran, el proveedor queda configurado automáticamente.'],
  ['shield', 'Validación', 'Se constata el CAE en ARCA, se controla que los importes cierren, que esté a nombre de una empresa del grupo y que no esté cargada en Shares.'],
  ['inbox', 'Revisión de observaciones', 'Las facturas que no superan un control pasan a “Para revisar”, con el motivo detallado. Una vez resuelto, continúan el circuito.'],
  ['send', 'Registro en Shares', 'Las facturas que superan los controles quedan en “Enviar a Shares”. Un aprobador las envía en lote. Ningún comprobante se registra sin aprobación.'],
];
async function vistaGuia(el) {
  if (esDirector()) return guiaDirector(el);
  if (esExt()) return guiaExt(el);   // sociedades de afuera: su propia guía (sin ARCA ni CUIT)
  const grupos = Object.entries(GRUPOS).filter(([k]) => k !== 'lectura').sort((a, b) => a[1].orden - b[1].orden);
  el.innerHTML = `<div class="encabezado"><div><h1>Guía de uso</h1><p>Funcionamiento del sistema, significado de cada motivo y atajos de teclado.</p></div>
    <div class="acciones"><button class="btn" id="b-bienv">${ICO.sparkle}Ver la bienvenida otra vez</button></div></div>
    <div class="panel"><div class="panel-titulo"><h2>El recorrido de una factura</h2></div>
      <ol class="pasos-guia">${PASOS_GUIA.map(([ic, t, d], i) => `<li><span class="num-paso">${ICO[ic]}<b>${i + 1}</b></span><div><div class="t">${esc(t)}</div><p>${esc(d)}</p></div></li>`).join('')}</ol></div>
    <div class="dos" style="margin-top:16px">
      <div class="panel"><div class="panel-titulo"><h2>Cómo revisar una factura</h2></div><div class="panel-pad guia-txt">
        <p><b>1. Revisá el recuadro de tareas.</b> Indica qué falta resolver. En proveedores nuevos, verificá el desglose contra el PDF y la cuenta sugerida (si proviene de Shares, es la habitual).</p>
        <p><b>2. Corregí lo que haga falta</b> en la pestaña Datos. Debajo se indica si los importes cierran al centavo.</p>
        <p><b>3. Confirmá.</b> Se guarda, se revalida y se abre la siguiente factura de la cola.</p>
        <p><b>¿Algo no corresponde?</b> “Rechazar” la saca del circuito (queda registrada y se puede reabrir). “Aceptar igual” deja pasar un control con un comentario que queda en el historial.</p>
        <p><b>Proveedor nuevo:</b> al confirmarlo (o automáticamente, si ARCA valida la factura), el sistema aprende la ubicación de cada dato y sus próximas facturas se procesan sin IA.</p></div></div>
      <div class="panel"><div class="panel-titulo"><h2>Atajos</h2></div><div class="panel-pad">
        <dl class="kv atajos"><dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Buscar desde cualquier pantalla. Un número abre esa factura (ej. 14).</dd>
          <dt><kbd>J</kbd> / <kbd>K</kbd></dt><dd>Bajar / subir en “Para revisar”.</dd><dt><kbd>Enter</kbd></dt><dd>Abrir la factura marcada.</dd><dt><kbd>/</kbd></dt><dd>Ir al buscador de la cola.</dd></dl>
        <h3 style="margin:18px 0 8px">Otras pantallas</h3>
        <div class="guia-txt"><p><b>Propuestas de pago:</b> se elige la sociedad y la fecha de pago, se seleccionan las facturas registradas en Shares (se sugieren las que vencen) y se envía al Director. Él aprueba u observa cada pago, separado en Gastos, Inversión y Materia prima. Lo aprobado se exporta y se marca pagado.</p><p><b>Agenda de pagos:</b> vencimientos por semana, con el CBU de cada proveedor. <b>Análisis de compras:</b> cuánto se compró por cuenta, proveedor y local. <b>Ficha del proveedor:</b> seleccioná un proveedor para ver sus compras, su configuración de lectura y su historial en Shares.</p></div></div></div>
    </div>
    <div class="panel"><div class="panel-titulo"><h2>Qué significa cada motivo</h2><span class="ayuda">los mismos que ves en “Para revisar”</span></div>
      <div class="motivos-guia">${grupos.map(([k, g]) => { const [bg, fg] = g.tono === 'acc' ? ['accent-soft', 'accent-ink'] : [g.tono + '-bg', g.tono];
        return `<section><h3 style="color:var(--${fg})"><span class="ico" style="background:var(--${bg});color:var(--${fg})">${ICO[g.ico]}</span>${esc(g.t)}</h3><dl>${Object.entries(MOTIVOS).filter(([, m]) => m[0] === k).map(([c, m]) => `<dt>${esc(m[1])} <span class="mono muted small">${c}</span></dt><dd>${esc(m[2])}</dd>`).join('')}</dl></section>`; }).join('')}</div></div>`;
  $('#b-bienv').onclick = () => bienvenida(true);
}
function bienvenida(forzar = false) {
  try { if (!forzar && localStorage.getItem('facturas_bienvenida')) return; localStorage.setItem('facturas_bienvenida', '1'); } catch { if (!forzar) return; }
  let i = 0;
  const pintar = (el, cerrar) => {
    const [ic, t, d] = PASOS_GUIA[i];
    el.innerHTML = `<div class="bienv"><span class="bienv-ico">${ICO[ic]}</span><span class="et">Paso ${i + 1} de ${PASOS_GUIA.length}</span><h2>${esc(t)}</h2><p class="muted">${esc(d)}</p>
      <div class="puntos">${PASOS_GUIA.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="acciones" style="justify-content:space-between;width:100%"><button class="btn btn-ghost" id="bv-salt">${i === PASOS_GUIA.length - 1 ? '' : 'Saltar'}</button>
        <span class="acciones">${i ? `<button class="btn" id="bv-ant">${ICO.back}Atrás</button>` : ''}<button class="btn btn-acento" id="bv-sig">${i === PASOS_GUIA.length - 1 ? 'Empezar' : 'Siguiente'} ${ICO.arrow}</button></span></div></div>`;
    $('#bv-sig', el).onclick = () => { if (i === PASOS_GUIA.length - 1) return cerrar(); i++; pintar(el, cerrar); };
    const a = $('#bv-ant', el); if (a) a.onclick = () => { i--; pintar(el, cerrar); };
    $('#bv-salt', el).onclick = cerrar;
  };
  modal('<div></div>', { alMontar: (el, cerrar) => pintar(el, cerrar) });
}

// ---------------------------------------------------------------------------
//  Ordenar cualquier tabla tocando el título de la columna (en toda la app).
//  Un toque: de mayor a menor (fechas e importes) o A→Z (texto). Otro toque: al revés.
//  Detecta solo si la columna es fecha, importe/número o texto. Se recuerda por pantalla.
// ---------------------------------------------------------------------------
const ORDEN = {
  // Una sola columna ordenada por tabla (la última que se tocó), recordada por pantalla
  clave: (th) => `orden:${location.hash.split('?')[0]}:${[...th.closest('table').querySelectorAll('thead th')].map(h => h.textContent.trim()).join('|')}`,
  valor(td) {
    if (!td) return { t: 'x', v: '' };
    if (td.dataset.orden != null) { const n = Number(td.dataset.orden); return isNaN(n) ? { t: 's', v: td.dataset.orden } : { t: 'n', v: n }; }
    // En celdas con avatar + nombre (proveedor) se usa el nombre, no las iniciales
    const base = td.querySelector('.prov b, b') || td;
    const txt = (base.innerText || base.textContent || '').trim().split('\n')[0].trim();
    let m = txt.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
    if (m) { const a = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : '0000'; return { t: 'n', v: Number(a + m[2].padStart(2, '0') + m[1].padStart(2, '0')) }; }
    m = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return { t: 'n', v: Number(m[1] + m[2] + m[3]) };
    m = txt.replace(/\s/g, '').match(/^(-)?(?:US\$|U\$S|USD|DOL|EUR|\$)?(-)?([\d.]+(?:,\d+)?)(\s*[MK])?/i);
    if (m && /\d/.test(m[3]) && !/^\d{11}$/.test(m[3]) && !/^\d{2}-\d{8}-\d$/.test(txt)) {
      let v = Number(m[3].replace(/\./g, '').replace(',', '.'));
      if (/M/i.test(m[4] || '')) v *= 1e6; else if (/K/i.test(m[4] || '')) v *= 1e3;
      if (m[1] || m[2]) v = -v;
      if (isFinite(v)) return { t: 'n', v };
    }
    return { t: 's', v: txt.toLowerCase() };
  },
  aplicar(th, dir) {
    const tabla = th.closest('table'); const tb = tabla && tabla.tBodies[0]; if (!tb) return;
    const i = [...th.parentElement.children].indexOf(th);
    const filas = [...tb.rows].filter(r => r.cells.length > 1);
    if (filas.length < 2) return;
    const vals = filas.map(r => ({ r, k: ORDEN.valor(r.cells[i]) }));
    const num = vals.filter(x => x.k.t === 'n').length >= vals.filter(x => x.k.t === 's' && x.k.v).length;
    vals.sort((a, b) => {
      let c;
      if (num) c = (a.k.t === 'n' ? a.k.v : -Infinity) - (b.k.t === 'n' ? b.k.v : -Infinity);
      else c = String(a.k.v).localeCompare(String(b.k.v), 'es', { numeric: true });
      return dir === 'asc' ? c : -c;
    });
    vals.forEach(x => tb.appendChild(x.r));
    tabla.querySelectorAll('thead th').forEach(h => h.removeAttribute('data-dir'));
    th.dataset.dir = dir;
  },
  // Primer toque: fechas/importes de mayor a menor; texto de la A a la Z
  primero(th) {
    const tb = th.closest('table')?.tBodies[0]; if (!tb) return 'desc';
    const i = [...th.parentElement.children].indexOf(th);
    const ks = [...tb.rows].slice(0, 15).map(r => ORDEN.valor(r.cells[i]));
    return ks.filter(k => k.t === 'n').length >= ks.filter(k => k.t === 's' && k.v).length ? 'desc' : 'asc';
  },
  // No se ordenan las tablas agrupadas (filas de grupo con colspan): se desarmarían los grupos
  ordenable: (th) => th && th.closest('thead') && !th.querySelector('input,button,select') && th.textContent.trim() && th.closest('table')?.tBodies[0] && !th.closest('table').querySelector('tbody tr.grupo-prov, tbody td[colspan]:not(.vacio)') && !th.closest('table').classList.contains('sin-orden'),
};
document.addEventListener('click', (e) => {
  const th = e.target.closest('th');
  if (!ORDEN.ordenable(th) || e.target.closest('input,button,select,a')) return;
  const dir = th.dataset.dir ? (th.dataset.dir === 'asc' ? 'desc' : 'asc') : ORDEN.primero(th);
  ORDEN.aplicar(th, dir);
  try { sessionStorage.setItem(ORDEN.clave(th), JSON.stringify({ i: [...th.parentElement.children].indexOf(th), dir })); } catch { }
});
// Las tablas que se dibujan de nuevo vuelven a quedar con el orden elegido
new MutationObserver(() => {
  clearTimeout(ORDEN._t);
  ORDEN._t = setTimeout(() => {
    document.querySelectorAll('table thead th').forEach(th => { if (ORDEN.ordenable(th)) th.classList.add('ordenable'); });
    document.querySelectorAll('table thead tr').forEach(tr => {
      const th0 = tr.querySelector('th.ordenable'); if (!th0) return;
      let g = null; try { g = JSON.parse(sessionStorage.getItem(ORDEN.clave(th0)) || 'null'); } catch { }
      const th = g && tr.children[g.i];
      if (th && ORDEN.ordenable(th) && th.dataset.dir !== g.dir) ORDEN.aplicar(th, g.dir);
    });
  }, 60);
}).observe(document.documentElement, { childList: true, subtree: true });

// Firma del Director: se muestra en la propuesta una vez que la resolvió (aprobó, aprobó en parte u observó todo)
function firmaDirector(L, d, R) {
  if (!L.resuelto_at || !['aprobado', 'parcial', 'cerrado', 'rechazado'].includes(L.estado)) return '';
  const nombre = persona(L.resuelto_por) || L.resuelto_nombre;
  const t = String(L.resuelto_at);
  const f = new Date(t.replace(' ', 'T') + (/Z|[+-]\d{2}:?\d{2}$/.test(t) ? '' : 'Z'));
  const ok = !Number.isNaN(f.getTime());
  const fecha = ok ? f.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }) : fmtF(t);
  const hora = ok ? f.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const aprob = d.items.filter(i => i.decision === 'aprobado').length;
  const titulo = L.estado === 'rechazado' ? 'Observada por' : aprob < d.items.length ? 'Autorizada en parte por' : 'Autorizada por';
  const detalle = L.estado === 'rechazado' ? `Observó los ${plu(d.items.length, 'pago', 'pagos')}` : `Aprobó ${aprob} de ${plu(d.items.length, 'pago', 'pagos')} por ${$$m(R.aprobado)}`;
  const rol = 'Director'; // solo el Director puede resolver (lo controla el worker)
  return `<div class="firma-wrap"><div class="firma ${L.estado === 'rechazado' ? 'firma-obs' : ''}">
    <div class="firma-et">${titulo}</div>
    <div class="firma-trazo" aria-hidden="true">${esc(nombre)}</div>
    <div class="firma-linea"></div>
    <div class="firma-nom">${esc(nombre)}${rol ? ` <span>· ${rol}</span>` : ''}</div>
    <div class="firma-fecha">${ICO.check}${esc(fecha)}${hora ? ` · ${hora} hs` : ''}</div>
    <div class="firma-det">${detalle}</div>
  </div></div>`;
}

// ---- No son facturas: lo que entró por mail y no es un comprobante (remitos, presupuestos, recibos, logos…) ----
// Vista limpia: a la izquierda la lista; a la derecha el archivo elegido con "Es factura" / "Descartar".
// Al resolver uno, pasa solo al siguiente.
// 2.30.1: el número del menú sale de la misma lista que se ve (el del tablero puede tener hasta un par de minutos)
function fijarContador(clave, n) { S.cnt = { at: Date.now(), ...(S.cnt || {}), [clave]: n }; pintarContadores(S.cnt); }
async function vistaNoFacturas(el) {
  const r = await api('/api/facturas?estado=no_factura&limite=500');
  fijarContador('nofact', r.facturas.length);
  let q = '', sel = r.facturas[0]?.id || null;
  const filtradas = () => r.facturas.filter(f => !q || `${f.archivo_nombre} ${f.mail_from} ${f.rechazo_motivo} ${f.razon_social_emisor || ''}`.toLowerCase().includes(q));
  const de = (m) => esc(String(m || '').replace(/<.*>/, '').replace(/"/g, '').trim() || m || '—');
  const corto = (t) => String(t || '').replace(/\s*\(no tiene CAE ni QR\)/, '').replace(/^La IA indicó que no es una factura.*$/, 'Según la IA, no es un comprobante');
  el.innerHTML = `<div class="encabezado"><div><h1>No son facturas</h1><p>Documentos recibidos por correo que no son comprobantes fiscales: remitos, presupuestos, recibos, estados de cuenta e imágenes de firmas. Seleccioná uno para visualizarlo. Si corresponde a una factura, “Es factura” la procesa nuevamente; de lo contrario, “Descartar”.</p></div>
      <div class="acciones">${puede('aprobador') ? '<button class="btn btn-ghost" id="b-desc-todas"></button>' : ''}</div></div>
    <div class="nf-grid">
      <div class="panel nf-lista"><div class="nf-buscar"><label class="campo-buscar">${ICO.search}<input id="q-nf" placeholder="Filtrar" aria-label="Filtrar"></label></div><div id="nf-items" role="listbox" aria-label="Archivos"></div></div>
      <div class="nf-ver"><div class="panel nf-cab" id="nf-cab"></div><div class="visor" id="visor"><div class="vacio"><span>Seleccioná un archivo de la lista</span></div></div></div>
    </div>`;
  const quitar = (ids) => {
    const fs = filtradas(), idx = fs.findIndex(f => f.id === sel);
    const set = new Set(ids); r.facturas = r.facturas.filter(f => !set.has(f.id));
    if (set.has(sel)) { const rest = filtradas(); sel = rest[Math.min(Math.max(idx, 0), rest.length - 1)]?.id || null; }
    fijarContador('nofact', r.facturas.length); pintar(true);
  };
  const pintarCab = () => {
    const f = r.facturas.find(x => x.id === sel);
    if (!f) { $('#nf-cab').innerHTML = '<p class="muted" style="margin:0">No hay documentos pendientes de clasificación.</p>'; $('#visor').innerHTML = '<div class="vacio"><span>Sin archivos</span></div>'; return; }
    $('#nf-cab').innerHTML = `<div class="nf-cab-t"><b title="${esc(f.archivo_nombre || '')}">${esc(f.archivo_nombre || 'archivo #' + f.id)}</b>
        <small>${de(f.mail_from)} · ${fmtFH(f.recibido_at)} · ${esc(corto(f.rechazo_motivo) || 'Sin CAE ni QR')}</small></div>
      <div class="acciones">${puede('carga') ? `<button class="btn btn-chico" id="nf-es">${ICO.check}Es factura</button>` : ''}${puede('aprobador') ? `<button class="btn btn-chico btn-negro" id="nf-desc">Descartar</button>` : ''}</div>`;
    // 2.30.0: sale de la lista al instante y se guarda por detrás; si falla, vuelve
    const alInstanteNf = (txt, pedir) => { const copia = { ...f }; quitar([f.id]); toast(txt);
      pedir().catch(e => { r.facturas.push(copia); fijarContador('nofact', r.facturas.length); pintar(false); toast('No se guardó: ' + e.message, true); }); };
    const be = $('#nf-es'); if (be) be.onclick = () => alInstanteNf('En cola para una nueva lectura con IA', () => api(`/api/facturas/${f.id}/es-factura`, { method: 'POST', body: { liviano: true } }));
    const bd = $('#nf-desc'); if (bd) bd.onclick = () => alInstanteNf('Descartado', () => api('/api/facturas/descartar', { method: 'POST', body: { ids: [f.id] } }));
  };
  const pintar = (conPdf) => {
    const fs = filtradas();
    if (sel && !fs.some(f => f.id === sel)) sel = fs[0]?.id || null;
    const bt = $('#b-desc-todas');
    if (bt) { bt.textContent = `Descartar ${q ? 'filtrados' : 'todos'} (${fs.length})`; bt.hidden = !fs.length; }
    $('#nf-items').innerHTML = fs.length ? fs.map(f => `<button type="button" class="nf-item ${f.id === sel ? 'on' : ''}" data-id="${f.id}" role="option" aria-selected="${f.id === sel}">
        <span class="t">${esc(f.archivo_nombre || 'archivo #' + f.id)}</span><span class="d">${esc(corto(f.rechazo_motivo) || '—')} · ${de(f.mail_from)}</span></button>`).join('')
      : '<div class="vacio">Sin documentos pendientes.</div>';
    $$('.nf-item', el).forEach(b => b.onclick = () => { sel = Number(b.dataset.id); pintar(true); });
    pintarCab();
    if (conPdf && sel) { $('#visor').innerHTML = '<div class="vacio"><span><span class="cargando"></span> Cargando…</span></div>'; cargarPdf(sel); }
  };
  $('#q-nf').oninput = (e) => { q = e.target.value.trim().toLowerCase(); pintar(true); };
  const bt = $('#b-desc-todas');
  if (bt) bt.onclick = () => conBoton(bt, async () => {
    const fs = filtradas();
    if (!fs.length || !await confirmar(`¿Descartar ${plu(fs.length, 'archivo', 'archivos')}? Quedarán rechazados con el motivo “no es factura” y podrán reabrirse desde Todas las facturas.`, { boton: 'Descartar', peligro: true })) return;
    const copia = fs.map(f => ({ ...f }));
    quitar(fs.map(f => f.id)); toast(`Descartados: ${fs.length}`);
    api('/api/facturas/descartar', { method: 'POST', body: { ids: copia.map(f => f.id) } }).catch(e => { r.facturas.push(...copia); fijarContador('nofact', r.facturas.length); pintar(false); toast('No se guardó: ' + e.message, true); });
  });
  pintar(true);
}

/* Marco común de Herramientas: botón negro "‹ Herramientas" arriba de la barra lateral y la ruta
   "Herramientas / Facturas / …" en la barra de arriba. No aparece para quien usa una sola app (operativos). */
(function marcoHerramientas() {
  try { if (localStorage.getItem('herr_portal') === '0') return; } catch (e) { /* sin storage */ }
  document.head.insertAdjacentHTML('beforeend', `<style id="herr-marco">
    .herr-volver { display: flex !important; align-items: center; gap: 9px; margin: 0 0 14px; padding: 10px 12px !important; border-radius: 12px !important; background: #15140f !important; color: #fff !important; text-decoration: none !important; font: 600 14px/1.1 'Instrument Sans', system-ui, sans-serif !important; box-shadow: none !important; }
    .herr-volver:hover { background: #2c2a22 !important; }
    .herr-volver svg { width: 16px !important; height: 16px !important; flex: none; color: #fff !important; }
    .herr-volver b { flex: 1; font-weight: 600; }
    .herr-ruta { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; }
    .herr-ruta a { color: inherit; opacity: .6; text-decoration: none; }
    .herr-ruta a:hover { opacity: 1; text-decoration: underline; }
    .herr-ruta i { font-style: normal; opacity: .45; }
    
  </style>`);
  const FLECHA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
  const GRILLA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
  const poner = () => {
    document.querySelectorAll('aside.side').forEach(s => {
      if (s.querySelector('.herr-volver')) return;
      const br = s.querySelector(':scope > .brand, :scope > .v-brand');
      (br || s).insertAdjacentHTML(br ? 'afterend' : 'afterbegin', `<a class="herr-volver" href="https://herramientas.luccianos.com.ar" title="Volver a Herramientas">${FLECHA}<b>Herramientas</b>${GRILLA}</a>`);
    });
    document.querySelectorAll('header.top .crumbs').forEach(c => {
      if (!c.querySelector('.herr-ruta')) c.insertAdjacentHTML('afterbegin', `<span class="herr-ruta"><a href="https://herramientas.luccianos.com.ar">Herramientas</a><i>/</i><span>Facturas</span><i>/</i></span> `);
    });
  };
  new MutationObserver(poner).observe(document.documentElement, { childList: true, subtree: true });
  poner();
})();

/* ---- Aviso de versión nueva (igual en todas las herramientas): si mientras la app está abierta se publica una
   versión nueva, aparece abajo "Hay una versión nueva" con el botón Actualizar. Se revisa cada 3 minutos y al volver a la pestaña (pidiendo index.html con una marca, para saltear la copia guardada de GitHub Pages). ---- */
(function avisoVersionNueva() {
  const APP = 'Facturas', MODO = 'v', BUILD = '';   // BUILD = nombre de la versión de esta copia (el mismo que CACHE en sw.js)
  let mostrado = false, base = null;
  // 2026-12-17: se saca la marca "act" de la dirección después de actualizar (queda prolija)
  try { const u = new URL(location.href); if (u.searchParams.has('act')) { u.searchParams.delete('act'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } } catch (e) { /* nada */ }
  async function hayNueva() {
    if (MODO === 'v') {
      const s = document.querySelector('script[src*="app.js"]');
      const actual = s && (s.getAttribute('src').match(/[?&]v=([^&]+)/) || [])[1];
      if (!actual) return false;
      const html = await (await fetch('index.html?_v=' + Date.now(), { cache: 'no-store' })).text();
      const nueva = (html.match(/app\.js\?v=([^"'&]+)/) || [])[1];
      return !!nueva && nueva !== actual;
    }
    if (MODO === 'sw') {
      const txt = await (await fetch('sw.js?_v=' + Date.now(), { cache: 'no-store' })).text();
      const nombre = (txt.match(/CACHE\s*=\s*["']([^"']+)["']/) || [])[1];
      // si ya se intentó actualizar a esa versión en esta pestaña, no se insiste (evita avisos repetidos)
      let ya = null; try { ya = sessionStorage.getItem('herr_v_intento'); } catch (e) { /* sin storage */ }
      return !!nombre && nombre !== BUILD && nombre !== ya;
    }
    const html = await (await fetch(location.pathname + '?_v=' + Date.now(), { cache: 'no-store' })).text();
    if (base === null) { base = html; return false; }
    return html !== base;
  }
  async function actualizar(b) {
    b.disabled = true; b.textContent = 'Actualizando…';
    if (MODO === 'sw') { try { const t = await (await fetch('sw.js?_v=' + Date.now(), { cache: 'no-store' })).text(); sessionStorage.setItem('herr_v_intento', (t.match(/CACHE\s*=\s*["']([^"']+)["']/) || [])[1] || ''); } catch (e) { /* nada */ } }
    try {
      if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    } catch (e) { /* igual se recarga */ }
    // 2026-12-17: se recarga con una marca en la dirección para que GitHub Pages no devuelva la copia vieja que guarda hasta 10 min
    try { const u = new URL(location.href); u.searchParams.set('act', Date.now()); location.replace(u.toString()); } catch (e) { location.reload(); }
  }
  function mostrar() {
    if (mostrado) return; mostrado = true;
    document.head.insertAdjacentHTML('beforeend', `<style id="herr-version">
      .herr-version { position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); z-index: 9999;
        display: flex; align-items: center; gap: 14px; padding: 10px 10px 10px 18px; border-radius: 999px; background: #15140f; color: #fff;
        font: 500 14px/1.2 'Instrument Sans', system-ui, sans-serif; box-shadow: 0 14px 34px rgba(21,20,15,.25); animation: herr-v-in .35s cubic-bezier(.16,1,.3,1); max-width: calc(100vw - 24px); }
      .herr-version b { font-weight: 600; }
      .herr-version button { border: 0; border-radius: 999px; padding: 9px 16px; background: #A8C686; color: #1d2f0d; font: 700 13.5px 'Instrument Sans', system-ui, sans-serif; cursor: pointer; white-space: nowrap; }
      .herr-version button:hover { background: #b9d59a; }
      @keyframes herr-v-in { from { opacity: 0; transform: translate(-50%, 12px); } }
      @media (max-width: 860px) { .herr-version { bottom: calc(86px + env(safe-area-inset-bottom, 0px)); } }
    </style>`);
    const d = document.createElement('div');
    d.className = 'herr-version'; d.setAttribute('role', 'status');
    d.innerHTML = `<span><b>Hay una versión nueva</b> de ${APP}</span><button type="button">Actualizar</button>`;
    d.querySelector('button').onclick = (e) => actualizar(e.currentTarget);
    document.body.appendChild(d);
  }
  // El botón de actualizar de arriba también trae la versión nueva si la hay (nadie tiene que saber Ctrl+F5)
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('#b-actualizar, #v-refrescar');
    if (b) hayNueva().then(n => { if (n) actualizar(document.createElement('button')); }).catch(() => null);
  }, true);
  const revisar = () => { if (!mostrado && navigator.onLine !== false) hayNueva().then(n => { if (n) mostrar(); }).catch(() => null); };
  setTimeout(revisar, 4000);
  setInterval(revisar, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisar(); });
})();

// ===========================================================================
//  MULTI-PAÍS (2.12.0): facturas de sociedades de otros países
//  Quien tiene más de una sociedad elige arriba “Sociedad: … ▾”. Con Argentina, la app es la de siempre.
//  Con otra sociedad se usan estas pantallas (#/x/...): subir el PDF, revisar lo que leyó la IA y enviar a Shares.
// ===========================================================================
const ESTADOS_EXT = { ext_recibida: ['En cola de lectura', 'b-recibida'], ext_leyendo: ['Leyendo', 'b-leyendo'], ext_revisar: ['Para revisar', 'b-excepcion'], ext_lista: ['Lista para Shares', 'b-lista'], ext_enviando: ['Enviando a Shares', 'b-enviando'], ext_cargada: ['Cargada en Shares', 'b-cargada'], ext_error: ['Error Shares', 'b-error_shares'], ext_rechazada: ['Rechazada', 'b-rechazada'] };
const badgeExt = (e) => `<span class="badge ${(ESTADOS_EXT[e] || [])[1] || ''}">${esc((ESTADOS_EXT[e] || [e])[0])}</span>`;
const MOTIVOS_EXT = { LECTURA: 'No se pudo leer', NO_ES_FACTURA: 'No parece factura', PROVEEDOR: 'Proveedor sin identificar', FALTAN_DATOS: 'Faltan datos', FECHA_FUTURA: 'Fecha futura', FECHA_DUDOSA: 'Fecha dudosa', FECHA_CORREGIDA: 'Fecha corregida', NO_CUADRA: 'No cuadra', ALICUOTA_PENDIENTE: 'IVA pendiente de Shares', RETENCION_PENDIENTE: 'Retención pendiente de Shares', ALICUOTA: 'Alícuota rara', RETENCION: 'Retención fuera de Italia/España', CUENTA_RETENCION: 'Falta la cuenta de retención', REPARTO: 'Reparto sin renglones', REPARTO_PROPUESTO: 'Reparto propuesto', REPARTO_NO_CIERRA: 'Renglones no cierran', CUENTA: 'Falta la cuenta', DUPLICADA: 'Duplicada', YA_EN_SHARES: 'Ya está en Shares', PROVEEDOR_POR_NOMBRE: 'Proveedor por nombre', SHARES_SIN_CONTROL: 'Sin control en Shares' };
const esExt = () => !!S.soc && S.soc !== 'ARGENTINA';
const socActual = () => (S.socs || []).find(s => s.sigla === S.soc) || { sigla: S.soc, nombre: S.soc };
const nroExt = (f) => f.numero_original || (f.numero != null ? `${String(f.pto_vta ?? '').padStart(4, '0')}-${String(f.numero).padStart(8, '0')}` : '—');
const monExt = (v, mon) => v == null || v === '' ? '—' : (mon ? esc(SIMBOLO[mon] || mon) + ' ' : '') + fmtNum.format(Number(v) || 0);
const PADRON_TXT = { sin_armar: 'Todavía no se armó', pendiente: 'Por empezar a armarse', corriendo: 'Armándose', completando: 'Terminando de armarse', completo: 'Completo' };

// ---- Moneda y datos bancarios según la sociedad ----
const MONEDA_REG = { ITA: 'EUR', ESP: 'EUR', U: 'UYU', USA: 'USD', CL: 'CLP', PY: 'PYG', MAR: 'MAD' };
const SIMBOLO = { PES: '$', EUR: '€', USD: 'USD', UYU: '$\u00a0UY', CLP: 'CLP$', PYG: '₲', MAD: 'MAD' };
const regionDeSigla = (s) => String(s || '').toUpperCase().replace(/\d+$/, '');
const monedaSoc = (sigla) => !sigla || sigla === 'ARGENTINA' ? 'PES' : (MONEDA_REG[regionDeSigla(sigla)] || 'PES');
function ponerMoneda(mon) { S.monLoc = mon || 'PES'; S.simbolo = SIMBOLO[S.monLoc] || S.monLoc; }
function conMoneda(mon, fn) { const a = [S.monLoc, S.simbolo]; ponerMoneda(mon || 'PES'); try { return fn(); } finally { S.monLoc = a[0]; S.simbolo = a[1]; } }
const esMonLocal = (m) => !m || m === 'PES' || m === (S.monLoc || 'PES');
const nombreMoneda = () => ({ PES: 'pesos', EUR: 'euros', USD: 'dólares', UYU: 'pesos uruguayos', CLP: 'pesos chilenos', PYG: 'guaraníes', MAD: 'dírhams' }[S.monLoc || 'PES'] || S.monLoc);
const txtBanco = () => (S.monLoc && S.monLoc !== 'PES') ? 'IBAN' : 'CBU';

// ---- Selector de sociedad (arriba, solo si tiene más de una): botón verde y lista agrupada por país ----
const GRUPO_REG = { ITA: 'Europa', ESP: 'Europa', U: 'Uruguay', USA: 'Estados Unidos', CL: 'Chile', PY: 'Paraguay', MAR: 'Marruecos' };
const PAIS_REG = { ITA: 'Italia', ESP: 'España', U: 'Uruguay', USA: 'Estados Unidos', CL: 'Chile', PY: 'Paraguay', MAR: 'Marruecos' };
const paisDeSoc = (s) => s.sigla === 'ARGENTINA' ? 'Argentina' : (PAIS_REG[regionDeSigla(s.region || s.sigla)] || '');
function selectorSoc(nav) {
  if (!S.socs || S.socs.length < 2) return '';
  // 2.27.2: el Director ve todas las sociedades juntas: el selector solo le sirve en Análisis (que va por moneda)
  if (esDirector() && nav !== 'analisis-pagos') return '';
  const act = socActual();
  const grupos = [];
  for (const s of S.socs) {
    const g = s.sigla === 'ARGENTINA' ? 'Argentina' : (GRUPO_REG[regionDeSigla(s.region || s.sigla)] || 'Otras');
    let x = grupos.find(y => y.g === g); if (!x) grupos.push(x = { g, items: [] }); x.items.push(s);
  }
  return `<div class="soc-sel" id="soc-sel"><button type="button" class="soc-btn" aria-haspopup="listbox" aria-expanded="false" title="Sociedad con la que trabajás">
      <span class="soc-ic">${act.sigla === 'ARGENTINA' ? ICO.store : ICO.building}</span><span class="soc-nom">${esc(act.nombre)}</span><span class="soc-ch">${ICO.chev}</span></button>
    <div class="soc-pan" role="listbox" hidden>${grupos.map(g => `<div class="soc-g">${esc(g.g)}</div>${g.items.map(s => `<button type="button" class="soc-op ${s.sigla === S.soc ? 'sel' : ''}" role="option" aria-selected="${s.sigla === S.soc}" data-soc="${esc(s.sigla)}">
        <span class="soc-av">${s.sigla === 'ARGENTINA' ? ICO.store : ICO.building}</span><span class="soc-t">${esc(s.nombre)}${s.sigla === 'ARGENTINA' ? '' : `<small>${esc(paisDeSoc(s))}</small>`}</span><span class="soc-ok">${ICO.check}</span></button>`).join('')}`).join('')}</div></div>`;
}
function elegirSoc(sigla) {
  S.soc = sigla;
  try { localStorage.setItem('facturas_soc', sigla); } catch { /* sin storage */ }
  S.cnt = null; S.cuentasExt = null; S.cuentas = null;
  const destino = esDirector() ? '#/propuestas' : (esExt() ? '#/x/inicio' : '#/tablero');
  if (location.hash === destino) router(); else location.hash = destino;
}
function conectarSelector() {
  const w = $('#soc-sel');
  if (!w) return;
  const btn = $('.soc-btn', w), pan = $('.soc-pan', w);
  const cerrar = () => { pan.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', fuera, true); document.removeEventListener('keydown', tecla, true); };
  const fuera = (e) => { if (!w.contains(e.target)) cerrar(); };
  const tecla = (e) => { if (e.key === 'Escape') { cerrar(); btn.focus(); } };
  btn.onclick = () => {
    if (!pan.hidden) return cerrar();
    pan.hidden = false; btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', fuera, true); document.addEventListener('keydown', tecla, true);
    ($('.soc-op.sel', pan) || $('.soc-op', pan))?.focus();
  };
  $$('.soc-op', pan).forEach(o => o.onclick = () => { cerrar(); if (o.dataset.soc !== S.soc) elegirSoc(o.dataset.soc); });
}

const RUTAS_EXT = [
  { re: /^#\/x\/inicio$/, v: vistaExtInicio, nav: 'x/inicio', miga: '<b>Inicio</b>' },
  { re: /^#\/x\/bandeja$/, v: (el) => vistaExtFacturas(el, 'revisar'), nav: 'x/bandeja', miga: 'Trabajo / <b>Para revisar</b>' },
  { re: /^#\/x\/shares$/, v: (el) => vistaExtFacturas(el, 'listas'), nav: 'x/shares', miga: 'Trabajo / <b>Enviar a Shares</b>' },
  { re: /^#\/x\/facturas$/, v: (el) => vistaExtFacturas(el, 'todas'), nav: 'x/facturas', miga: 'Trabajo / <b>Todas las facturas</b>' },
  { re: /^#\/x\/factura\/(\d+)$/, v: vistaExtFactura, nav: 'x/bandeja', miga: 'Trabajo / <b>Factura</b>' },
  { re: /^#\/x\/proveedores$/, v: vistaExtProveedores, nav: 'x/proveedores', miga: 'Datos / <b>Proveedores</b>' },
  { re: /^#\/x\/config$/, v: vistaExtConfig, nav: 'x/config', miga: 'Datos / <b>Configuración</b>' },
  // Pagos y análisis: las mismas pantallas que Argentina, con los datos de la sociedad elegida
  { re: /^#\/pagos$/, v: vistaPagos, nav: 'pagos', miga: 'Trabajo / <b>Agenda de pagos</b>' },
  { re: /^#\/propuestas$/, v: vistaPropuestas, nav: 'propuestas', miga: 'Pagos / <b>Propuestas</b>' },
  { re: /^#\/pagos-resueltos$/, v: vistaPagosResueltos, nav: 'pagos-resueltos', miga: 'Pagos / <b>Ya resueltas</b>' },   // 2.27.0: Director
  { re: /^#\/propuesta\/nueva$/, v: vistaPropuestaEditar, nav: 'propuestas', miga: 'Pagos / <b>Nueva propuesta</b>' },
  { re: /^#\/propuesta\/(\d+)\/editar$/, v: vistaPropuestaEditar, nav: 'propuestas', miga: 'Pagos / <b>Editar propuesta</b>' },
  { re: /^#\/pago\/(\d+)$/, v: vistaLote, nav: 'propuestas', miga: 'Pagos / <b>Propuesta</b>' },
  { re: /^#\/analisis-pagos$/, v: vistaAnalisisPagos, nav: 'analisis-pagos', miga: 'Pagos / <b>Análisis de pagos</b>' },
  { re: /^#\/pagos-ajustes$/, v: vistaAjustesPagos, nav: 'propuestas', miga: 'Pagos / <b>Ajustes</b>' },
  { re: /^#\/tesoreria$/, v: vistaTesoreria, nav: 'tesoreria', miga: 'Pagos / <b>Pagos de Tesorería</b>' },   // 2.25.0: admin lo ve (solo lectura)
  { re: /^#\/analisis$/, v: vistaAnalisis, nav: 'analisis', miga: 'Datos / <b>Análisis de compras</b>' },
  { re: /^#\/guia$/, v: vistaGuia, nav: 'guia', miga: '<b>Guía de uso</b>' },
  { re: /^#\/cuenta$/, v: vistaMiCuenta, nav: '', miga: '<b>Mi cuenta</b>' },
];
// Mismo marco que Argentina: mismas secciones, mismo orden y mismos nombres. Cambian solo los datos de atrás.
function shellExt(ruta) {
  const a = ruta.nav, soc = socActual();
  const it = (k, ic, t, cnt = '') => `<a href="#/${k}" class="${k === a ? 'activo' : ''}" ${k === a ? 'aria-current="page"' : ''}>${ICO[ic]}<span>${t}</span>${cnt}</a>`;
  const rol = { admin: 'Administrador', aprobador: 'Aprobador', carga: 'Carga', director: 'Director', consulta: 'Consulta' }[S.user.rol] || S.user.rol;
  const dir = esDirector();
  return `<div class="app">
    <aside class="side">
      <a class="brand" href="#/${dir ? 'propuestas' : 'x/inicio'}"><img src="logo-negro.png" alt="Lucciano's"><span>Facturas de proveedores</span></a>
      <nav class="nav" aria-label="Secciones">
        ${dir ? `${it('propuestas', 'coin', 'Aprobar pagos', '<span class="cnt hot" data-cnt="pagos"></span>')}${it('pagos-resueltos', 'check', 'Ya resueltas')}${it('analisis-pagos', 'chart', 'Análisis de pagos')}<div class="grp-t">Ayuda</div>${it('guia', 'book', 'Cómo aprobar')}` : `
        ${it('x/inicio', 'home', 'Inicio')}
        <div class="grp-t">Facturas</div>
        ${it('x/bandeja', 'inbox', 'Para revisar', '<span class="cnt hot" data-cnt="xrevisar"></span>')}
        ${puede('aprobador') ? it('x/shares', 'send', 'Enviar a Shares', '<span class="cnt" data-cnt="xlista"></span>') : ''}
        ${it('x/facturas', 'doc', 'Todas las facturas')}
        <div class="grp-t">Pagos</div>
        ${it('pagos', 'calendar', 'Agenda de pagos')}
        ${puede('aprobador') ? it('propuestas', 'coin', 'Propuestas', '<span class="cnt" data-cnt="pagos"></span>') : ''}
        ${puede('admin') ? it('tesoreria', 'check', 'Pagos de Tesorería') : ''}
        ${puede('admin') ? it('analisis-pagos', 'chart', 'Análisis de pagos') : ''}
        <div class="grp-t">Datos</div>
        ${it('x/proveedores', 'users', 'Proveedores')}
        ${it('analisis', 'chart', 'Análisis de compras')}
        ${puede('admin') ? it('x/config', 'gear', 'Configuración') : ''}
        <div class="grp-t">Ayuda</div>
        ${it('guia', 'book', 'Guía de uso')}`}
      </nav>
      <div class="me"><a class="av" href="#/cuenta" title="Mi cuenta">${esc(iniciales(S.user.nombre))}</a>
        <a class="who" href="#/cuenta"><b>${esc(S.user.nombre)}</b><small>${esc(rol)}</small></a>
        <div class="ibtns"><button class="ibtn" id="b-tema" title="Claro / oscuro" aria-label="Cambiar tema">${temaActual() === 'dark' ? ICO.sun : ICO.moon}</button><a class="ibtn" href="${PORTAL}" title="Volver al portal" aria-label="Volver al portal">${svgI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>')}</a></div></div>
    </aside>
    <div style="min-width:0">
      <header class="top"><img class="marca-m" src="logo-negro.png" alt="Lucciano's"><div class="crumbs">${ruta.miga}</div>
        ${dir ? '<span style="flex:1"></span>' : `<label class="buscar">${ICO.search}<input id="buscar-global" placeholder="Buscar…" aria-label="Buscar factura o proveedor (Ctrl K)" title="Buscar factura o proveedor (Ctrl K)"></label><span style="flex:1"></span>`}
        ${selectorSoc(ruta.nav)}<button class="ibtn" id="b-actualizar" title="Actualizar" aria-label="Actualizar">${ICO.refresh}</button></header>
      <main id="vista" class="entra"><div class="vacio"><span class="cargando"></span></div></main>
    </div></div>
    <nav class="mnav" aria-label="Secciones">${dir ? `
      <a href="#/propuestas" class="${a === 'propuestas' ? 'activo' : ''}">${ICO.coin}Aprobar<span class="cnt hot" data-cnt="pagos"></span></a>
      <a href="#/pagos-resueltos" class="${a === 'pagos-resueltos' ? 'activo' : ''}">${ICO.check}Resueltas</a>
      <a href="#/analisis-pagos" class="${a === 'analisis-pagos' ? 'activo' : ''}">${ICO.chart}Análisis</a>
      <a href="#/guia" class="${a === 'guia' ? 'activo' : ''}">${ICO.book}Ayuda</a>` : `
      <a href="#/x/inicio" class="${a === 'x/inicio' ? 'activo' : ''}">${ICO.home}Inicio</a>
      <a href="#/x/bandeja" class="${a === 'x/bandeja' ? 'activo' : ''}">${ICO.inbox}Revisar<span class="cnt hot" data-cnt="xrevisar"></span></a>
      ${puede('aprobador') ? `<a href="#/x/shares" class="${a === 'x/shares' ? 'activo' : ''}">${ICO.send}Shares</a>` : ''}
      <a href="#/x/facturas" class="${a === 'x/facturas' ? 'activo' : ''}">${ICO.doc}Facturas</a>
      <a href="#/x/proveedores" class="${a === 'x/proveedores' ? 'activo' : ''}">${ICO.users}Proveed.</a>`}
    </nav>`;
}
async function routerExt(h) {
  // Links de pagos o análisis a una factura: en una sociedad de afuera se abre su pantalla
  const mf = h.match(/^#\/factura\/(\d+)$/);
  if (mf) { location.replace('#/x/factura/' + mf[1]); return; }
  if (esDirector() && !/^#\/(propuestas|pagos-resueltos|pago\/\d+|analisis-pagos|guia|cuenta)$/.test(h)) { location.replace('#/propuestas'); return; }
  const r = RUTAS_EXT.find(x => x.re.test(h));
  if (!r) { const ir = esDirector() ? '#/propuestas' : '#/x/inicio'; location.replace(ir); return routerExt(ir); }
  const m = h.match(r.re) || [];
  $('#app').innerHTML = shellExt(r);
  $('#b-actualizar').onclick = actualizar;
  $('#b-tema').onclick = alternarTema;
  conectarSelector();
  // Buscador de arriba: un número abre esa factura; si no, busca en todas las facturas de la sociedad
  const bg = $('#buscar-global');
  if (bg) bg.onkeydown = (e) => {
    if (e.key !== 'Enter' || !bg.value.trim()) return;
    const q = bg.value.trim();
    if (/^#?\d{1,6}$/.test(q)) { location.hash = '#/x/factura/' + q.replace('#', ''); return; }
    sessionStorage.setItem('ext_q', q);
    if (location.hash === '#/x/facturas') router(); else location.hash = '#/x/facturas';
  };
  S.vista = h;
  window.scrollTo(0, 0);
  contadoresExt();
  try { await r.v($('#vista'), ...m.slice(1)); }
  catch (e) { if (S.token && $('#vista')) { $('#vista').innerHTML = `<div class="panel panel-pad"><h2>No se pudo cargar</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-acento" id="b-reint">${ICO.refresh}Reintentar</button></div>`; $('#b-reint').onclick = router; } }
}
async function contadoresExt(t = null) {
  try {
    if (esDirector()) { const rp = await api('/api/pagos/resumen'); return pintarContadores({ pagos: rp.esperando || 0 }); }
    t = t || await api('/api/ext/tablero?pais=' + S.soc);
    const rp = puede('aprobador') ? await api('/api/pagos/resumen').catch(() => ({})) : {};
    pintarContadores({ xrevisar: t.por_estado?.ext_revisar?.n || 0, xlista: (t.por_estado?.ext_lista?.n || 0) + (t.por_estado?.ext_error?.n || 0), pagos: rp.borradores || 0 });
  } catch { /* no es crítico */ }
}
async function cuentasExtF(forzar = false) {
  if (!S.cuentasExt || S.cuentasExt.pais !== S.soc || forzar) S.cuentasExt = { pais: S.soc, lista: (await api('/api/ext/cuentas?pais=' + S.soc + (forzar ? '&forzar=1' : ''))).cuentas };
  return S.cuentasExt.lista;
}
const fmtUSD = (v) => 'USD ' + (Number(v) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- Inicio de la sociedad: el mismo tablero que Argentina ----
async function vistaExtInicio(el) {
  const t = await api('/api/ext/tablero?pais=' + S.soc);
  contadoresExt(t);
  const pe = (k) => t.por_estado[k] || { n: 0, monto: 0 };
  const soc = socActual();
  const nRev = pe('ext_revisar').n, nLee = pe('ext_recibida').n + pe('ext_leyendo').n, nLista = pe('ext_lista').n, nErr = pe('ext_error').n;
  const hora = new Date().getHours();
  const saludo = hora < 13 ? 'Buen día' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';
  const hoyTxt = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  const pad = t.padron || {};
  const maxM = Math.max(1, ...(t.motivos || []).map(x => x.n));
  el.innerHTML = `
    <div class="encabezado">
      <div><h1>${saludo}, ${esc(String(S.user.nombre).split(' ')[0])}</h1><p>${esc(hoyTxt.charAt(0).toUpperCase() + hoyTxt.slice(1))} · ${esc(soc.nombre)} · las facturas se cargan subiendo el PDF</p></div>
      <div class="acciones">${S.user.rol !== 'consulta' ? `<button class="btn btn-negro" id="b-subir">${ICO.upload}Subir factura</button>` : ''}</div>
    </div>
    <section class="hero ${nRev ? '' : 'tranqui'}">
      <div><span class="et">Para revisar ahora</span>
        <h2>${nRev ? `${nRev} ${nRev === 1 ? 'factura requiere' : 'facturas requieren'} revisión` : 'No hay facturas pendientes de revisión'}</h2>
        <p>${nRev ? 'Cada una indica qué le falta. Lo más común: elegir el proveedor la primera vez o confirmar la cuenta.' : nLista ? 'Las que están listas pueden enviarse desde “Enviar a Shares”.' : 'Subí el PDF de una factura y la app la lee automáticamente.'}</p>
        ${(t.motivos || []).length ? `<div class="motivos">${t.motivos.map(m => `<span>${m.n} · ${esc((MOTIVOS_EXT[m.cod] || m.cod).toLowerCase())}</span>`).join('')}</div>` : ''}</div>
      <div class="lado"><span class="grande">${nRev}</span>${nRev ? `<a class="btn btn-acento btn-grande" href="#/x/bandeja">Empezar a revisar ${ICO.arrow}</a>` : puede('aprobador') && nLista ? `<a class="btn btn-acento btn-grande" href="#/x/shares">Ver listas para Shares ${ICO.arrow}</a>` : ''}</div>
    </section>
    <nav class="panel recorrido" aria-label="Recorrido de las facturas">
      <a href="#/x/facturas"><h3>Recibidas hoy</h3><div class="v">${t.recibidas_hoy || 0}</div><div class="s">${t.recibidas_mes || 0} en el mes</div></a>
      <a href="#/x/bandeja"><h3>Leyendo</h3><div class="v">${nLee}</div><div class="s">tardan unos minutos</div></a>
      <a href="#/x/bandeja" class="${nRev ? 'act' : ''}"><h3>Para revisar</h3><div class="v">${nRev}</div><div class="s">${$$corto(pe('ext_revisar').monto)}</div></a>
      <a href="${puede('aprobador') ? '#/x/shares' : '#/x/facturas'}" class="bien"><h3>Listas para Shares</h3><div class="v">${nLista}</div><div class="s">${$$corto(pe('ext_lista').monto)}</div></a>
      <a href="${nErr ? '#/x/shares' : '#/x/facturas'}" class="${nErr ? 'mal' : ''}"><h3>Cargadas en el mes</h3><div class="v">${t.cargadas_mes}</div><div class="s">${nErr ? `${nErr} con error de Shares` : `${pe('ext_cargada').n} en total`}</div></a>
    </nav>
    <div class="kpis">
      <a class="kpi" href="#/x/proveedores"><div class="et">Proveedores reconocidos</div><div class="val">${pad.proveedores || 0}</div><div class="sub">padrón de Shares · ${esc((PADRON_TXT[pad.estado] || pad.estado || '').toLowerCase())}</div></a>
      <a class="kpi" href="#/pagos"><div class="et">Vencen en 7 días</div><div class="val">${$$corto(t.vencen_7_dias?.monto || 0)}</div><div class="sub">${plu(t.vencen_7_dias?.n || 0, 'factura', 'facturas')}</div></a>
      <div class="kpi"><div class="et">Lectura del mes</div><div class="val">${t.gasto_ia_mes?.lecturas || 0}</div><div class="sub">facturas leídas con IA</div></div>
      ${puede('admin') ? `<a class="kpi" href="#/x/config" data-tab="gasto"><div class="et">Gasto en IA del mes</div><div class="val">${fmtUSD(t.gasto_ia_mes?.usd)}</div><div class="sub">de esta sociedad · ver detalle</div></a>` : ''}
    </div>
    <div class="dos">
      <div class="panel"><div class="panel-titulo"><h2>Qué está trabando</h2><span class="ayuda">seleccioná un motivo para ver las facturas</span></div>
        ${(t.motivos || []).length ? `<ul class="traba">${t.motivos.map(m => `<li data-href="#/x/bandeja" tabindex="0"><span class="ico" style="background:var(--${/PENDIENTE/.test(m.cod) ? 'warn-bg' : 'neg-bg'});color:var(--${/PENDIENTE/.test(m.cod) ? 'warn' : 'neg'})">${ICO[/PENDIENTE/.test(m.cod) ? 'clock' : 'alert']}</span>
          <div><div class="t">${esc(MOTIVOS_EXT[m.cod] || m.cod)}</div><div class="barrita"><i style="width:${Math.round(100 * m.n / maxM)}%;background:var(--${/PENDIENTE/.test(m.cod) ? 'warn' : 'neg'})"></i></div></div><span class="n">${m.n}</span></li>`).join('')}</ul>`
        : `<div class="vacio"><span class="grande">Nada trabado</span>No hay facturas con observaciones.</div>`}</div>
      <div class="panel"><div class="panel-titulo"><h2>Últimas que entraron</h2><a class="btn btn-ghost btn-chico" href="#/x/facturas">Ver todas</a></div>
        ${t.ultimas.length ? `<ul class="feed">${t.ultimas.map(f => `<li data-id="${f.id}" tabindex="0">${cuad(f.razon_social_emisor || f.archivo_nombre)}<div style="min-width:0"><div class="t">${esc(f.razon_social_emisor || f.archivo_nombre || 'Sin identificar')}</div><div class="d">${f.tipo === 'NC' ? 'Nota de crédito' : 'Factura'} ${esc(nroExt(f))}</div></div>
          <div class="r"><b>${monExt(f.total, f.moneda)}</b>${badgeExt(f.estado)}</div></li>`).join('')}</ul>` : '<div class="vacio">Todavía no se subió ninguna factura de esta sociedad.</div>'}</div>
    </div>`;
  if ($('#b-subir', el)) $('#b-subir', el).onclick = modalSubirExt;
  if (puede('aprobador')) api('/api/pagos/resumen').then(rp => {
    const txt = [rp.esperando ? `${plu(rp.esperando, 'propuesta', 'propuestas')} esperando al Director` : '', rp.por_pagar ? `${plu(rp.por_pagar, 'pago aprobado pendiente', 'pagos aprobados pendientes')}` : '', rp.borradores ? `${plu(rp.borradores, 'borrador', 'borradores')}` : ''].filter(Boolean);
    const hero = $('.hero', el);
    if (txt.length && hero && !$('.aviso-pagos', el)) hero.insertAdjacentHTML('afterend', `<a class="panel panel-pad aviso-pagos" href="#/propuestas">${ICO.coin}<span><b>Pagos:</b> ${esc(txt.join(' · '))}</span>${ICO.arrow}</a>`);
  }).catch(() => null);
  $$('.feed li', el).forEach(li => li.onclick = li.onkeydown = (e) => { if (e.type === 'keydown' && e.key !== 'Enter') return; location.hash = '#/x/factura/' + li.dataset.id; });
  $$('.traba li', el).forEach(li => li.onclick = li.onkeydown = (e) => { if (e.type === 'keydown' && e.key !== 'Enter') return; location.hash = li.dataset.href; });
  $$('[data-tab]', el).forEach(a => a.onclick = () => sessionStorage.setItem('ext_cfg_tab', a.dataset.tab));
}

function modalSubirExt() {
  const soc = socActual();
  modal(`<h2>Subir facturas</h2><p class="muted">Se cargan en <b>${esc(soc.nombre)}</b>. Podés subir <b>una o varias juntas</b>: la IA las lee automáticamente, aunque cierres esta ventana.</p>
    <label class="drop" id="drop"><input type="file" accept="application/pdf" multiple hidden id="f-pdf">${ICO.upload}<span>Arrastrá uno o varios PDF o <u>elegilos</u></span><small class="muted">Podés elegir varios a la vez (Ctrl o Shift) · hasta 15 MB cada uno</small></label>
    <div id="sub-res" class="small" style="margin-top:12px;display:flex;flex-direction:column;gap:6px"></div>`, {
    alMontar: (el) => {
      const drop = $('#drop', el), inp = $('#f-pdf', el), res = $('#sub-res', el);
      const subir = async (files) => {
        for (const file of files) {
          if (file.type !== 'application/pdf') { res.insertAdjacentHTML('beforeend', `<div class="linea-res mal">${ICO.x}${esc(file.name)}: no es PDF</div>`); continue; }
          if (file.size > 15e6) { res.insertAdjacentHTML('beforeend', `<div class="linea-res mal">${ICO.x}${esc(file.name)}: supera 15 MB</div>`); continue; }
          const linea = document.createElement('div');
          linea.innerHTML = `<span class="cargando"></span> ${esc(file.name)} — subiendo…`;
          res.appendChild(linea);
          try {
            const b64 = await new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = err; fr.readAsDataURL(file); });
            const r = await api('/api/ext/facturas/subir', { method: 'POST', body: { pais: S.soc, archivo_nombre: file.name, pdf_base64: b64 } });
            if (r.repetida) { linea.className = 'linea-res bien'; linea.innerHTML = `${ICO.info}${esc(file.name)}: ya estaba subida → <a href="#/x/factura/${r.id}">#${r.id}</a> ${badgeExt(r.estado)}`; continue; }
            linea.className = 'linea-res bien';
            linea.innerHTML = `${ICO.check}${esc(file.name)} → <a href="#/x/factura/${r.id}">#${r.id}</a> <span class="muted">${r.al_instante ? 'leyéndose (unos segundos)' : 'se lee automáticamente en unos minutos'}</span>`;
          } catch (e) { linea.className = 'linea-res mal'; linea.innerHTML = `${ICO.x}${esc(file.name)}: ${esc(e.message)}`; }
        }
        S.cnt = null;
        if (/^#\/x\/(inicio|facturas)$/.test(location.hash)) router();
      };
      inp.onchange = () => subir([...inp.files]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('sobre'); };
      drop.ondragleave = () => drop.classList.remove('sobre');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('sobre'); subir([...e.dataTransfer.files]); };
    },
  });
}

// ---- Listas de facturas de la sociedad: "Para revisar", "Enviar a Shares" y "Todas las facturas" ----
const FILTROS_EXT = { revisar: ['Para revisar', 'ext_revisar,ext_recibida,ext_leyendo'], listas: ['Listas para Shares', 'ext_lista,ext_error,ext_enviando'], cargadas: ['Cargadas', 'ext_cargada'], rechazadas: ['Rechazadas', 'ext_rechazada'], todas: ['Todas', ''] };
async function vistaExtFacturas(el, modo = 'todas') {
  let filtro = modo === 'todas' ? (sessionStorage.getItem('ext_filtro') || 'todas') : modo;
  sessionStorage.removeItem('ext_filtro');
  const q0 = sessionStorage.getItem('ext_q') || ''; sessionStorage.removeItem('ext_q');
  const TIT = {
    revisar: ['Para revisar', 'Facturas con observaciones pendientes. Cada fila indica el motivo; una vez resuelto, la factura continúa el circuito.'],
    listas: ['Enviar a Shares', 'Facturas que superaron todos los controles. Se envían de a una o todas juntas; antes de cada envío se controla en vivo que no estén ya en Shares.'],
    todas: ['Todas las facturas', `Registro completo de las facturas de ${socActual().nombre}, con acceso al PDF original.`],
  }[modo];
  el.innerHTML = `<div class="encabezado"><div><h1>${TIT[0]}</h1><p>${esc(TIT[1])}</p></div>
    <div class="acciones">${modo === 'listas' && puede('aprobador') ? `<button class="btn btn-acento" id="b-env-todas" hidden>${ICO.send}Enviar todas a Shares</button>` : ''}${S.user.rol !== 'consulta' ? `<button class="btn btn-negro" id="b-subir">${ICO.upload}Subir factura</button>` : ''}</div></div>
    ${modo === 'todas' ? `<div class="seg" role="tablist" id="seg">${Object.entries(FILTROS_EXT).map(([k, [t]]) => `<button data-f="${k}" class="${k === filtro ? 'on' : ''}" role="tab">${esc(t)}</button>`).join('')}</div>` : ''}
    <div class="panel"><div class="filtros"><div class="campo ancho"><label for="q">Buscar</label><input id="q" placeholder="Proveedor, identificador fiscal, número o #id" value="${esc(q0)}"></div></div>
      <div class="tabla-wrap"><table><thead><tr><th>Proveedor</th><th>Estado</th><th>Comprobante</th><th>Emisión</th><th class="num">Total</th><th>${modo === 'listas' ? 'Cuenta' : 'Motivos'}</th></tr></thead><tbody id="tb"></tbody></table></div>
      <div class="paginacion"><span id="pg-info"></span></div></div>`;
  let lista = [];
  const cargar = async () => {
    const p = new URLSearchParams({ pais: S.soc, limite: 300 });
    if (FILTROS_EXT[filtro][1]) p.set('estado', FILTROS_EXT[filtro][1]);
    if ($('#q').value.trim()) p.set('q', $('#q').value.trim());
    const r = await api('/api/ext/facturas?' + p);
    lista = r.facturas;
    guardarCola(lista.map(f => f.id)); sessionStorage.setItem('ext_volver', location.hash);
    $('#tb').innerHTML = lista.length ? lista.map(f => `<tr class="click" data-id="${f.id}">
      <td><div class="prov">${cuad(f.razon_social_emisor || f.archivo_nombre)}<div><b>${esc(f.razon_social_emisor || f.archivo_nombre || 'Sin identificar')}</b><small class="mono">${f.id_fiscal ? esc(f.id_fiscal) + ' · ' : ''}#${f.id}</small></div></div></td>
      <td>${badgeExt(f.estado)}<small class="sub-celda">recibida ${fmtFH(f.recibido_at)}</small></td>
      <td class="mono">${f.tipo === 'NC' ? 'NC ' : ''}${esc(nroExt(f))}</td>
      <td class="mono">${fmtF(f.fecha_emision)}${f.fecha_vto ? `<small class="sub-celda">vence ${fmtF(f.fecha_vto)}</small>` : ''}</td>
      <td class="num"><b>${monExt(f.total, f.moneda)}</b></td>
      <td class="celda-motivos">${f.estado === 'ext_rechazada' && f.rechazo_motivo ? `<div class="small muted">${esc(f.rechazo_motivo)}</div>` : `<div class="chips">${(f.motivos || []).slice(0, 3).map(c => `<span class="badge ${/PENDIENTE/.test(c) ? 'b-aviso' : 'b-critica'}">${esc(MOTIVOS_EXT[c] || c)}</span>`).join('')}</div>${f.estado === 'ext_error' && f.error_proceso ? `<div class="small muted">${esc(String(f.error_proceso).slice(0, 80))}</div>` : ''}`}</td></tr>`).join('')
      : `<tr><td colspan="6" class="vacio">${modo === 'revisar' ? '<span class="grande">Sin pendientes</span>No hay facturas pendientes de revisión.' : modo === 'listas' ? 'No hay facturas listas para enviar.' : 'No hay facturas para mostrar.'}</td></tr>`;
    const tot = lista.reduce((a, f) => a + (Number(f.total) || 0), 0);
    $('#pg-info').textContent = `${plu(r.total, 'factura', 'facturas')} · ${$$m(tot)}${r.total > lista.length ? ` · se muestran ${lista.length}` : ''}`;
    $$('#tb tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/x/factura/' + tr.dataset.id; });
    const be = $('#b-env-todas');
    if (be) { const listas = lista.filter(f => f.estado === 'ext_lista'); be.hidden = listas.length < 2; be.innerHTML = `${ICO.send}Enviar las ${listas.length} a Shares`; }
  };
  $$('#seg button').forEach(b => b.onclick = () => { filtro = b.dataset.f; $$('#seg button').forEach(x => x.classList.toggle('on', x === b)); cargar(); });
  let deb;
  $('#q').oninput = () => { clearTimeout(deb); deb = setTimeout(cargar, 300); };
  if ($('#b-subir')) $('#b-subir').onclick = modalSubirExt;
  if ($('#b-env-todas')) $('#b-env-todas').onclick = async () => {
    const listas = lista.filter(f => f.estado === 'ext_lista');
    if (!await confirmar(`Se envían ${listas.length} facturas a Shares, de a una. Antes de cada una se controla en vivo que no esté ya cargada.`, { boton: 'Enviar a Shares' })) return;
    // 2.30.0: se envían por detrás (de a una); se puede seguir trabajando y al terminar se avisa
    toast(`Enviando ${plu(listas.length, 'factura', 'facturas')} a Shares en segundo plano`);
    const b = $('#b-env-todas'); if (b) { b.disabled = true; b.textContent = 'Enviando…'; }
    (async () => {
      let ok = 0; const mal = [];
      for (const f of listas) {
        try { const r = await api(`/api/ext/facturas/${f.id}/enviar`, { method: 'POST' }); if (r.ok) ok++; else mal.push(`#${f.id}: ${r.mensaje}`); }
        catch (e) { mal.push(`#${f.id}: ${e.message}`); if (/HTTP 429|Shares no acept/.test(e.message)) break; }
      }
      toast(`${plu(ok, 'factura cargada', 'facturas cargadas')} en Shares${mal.length ? ` · ${mal.length} con problema` : ''}`, !!mal.length);
      if (mal.length) modal(`<h2>Algunas no se enviaron</h2><ul class="small">${mal.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`);
      S.cnt = null; if (b?.isConnected) cargar(); contadoresExt();
    })();
  };
  await cargar();
}

// ---- Guía de uso para las sociedades de afuera (Blas, Belu): sin ARCA ni CUIT ----
const PASOS_GUIA_EXT = [
  ['upload', 'Se sube el PDF', 'Desde “Subir factura” (o arrastrándolo). Queda guardado en Drive y entra a la fila de lectura. No hace falta esperar con la pantalla abierta.'],
  ['sparkle', 'La IA lo lee', 'En unos minutos lee proveedor, identificador fiscal (partita IVA, NIF, RUT, EIN), número, fechas, IVA por alícuota, total y, si figura, el IBAN. Funciona con facturas en italiano, español o inglés.'],
  ['users', 'Se reconoce al proveedor', 'Por su identificador fiscal, con la lista de proveedores de Shares de la sociedad (se arma automáticamente). Si no aparece, se elige de la lista o se pone su número de Shares.'],
  ['shield', 'Controles', 'Que los importes cierren, que tenga cuenta, que no esté repetida en la app ni ya cargada en Shares. Si algo falta, queda en “Para revisar” con el motivo.'],
  ['send', 'Se envía a Shares', 'Un aprobador la manda desde la factura o todas juntas desde “Enviar a Shares”. Antes de cada envío se controla en vivo que no esté ya cargada.'],
  ['coin', 'Se paga', 'Desde “Propuestas de pago”: se arma la propuesta de la sociedad con su fecha de pago y la aprueba el Director. Cuando Shares la da por pagada, se marca automáticamente.'],
];
async function guiaExt(el) {
  const soc = socActual();
  el.innerHTML = `<div class="encabezado"><div><h1>Guía de uso</h1><p>Cómo funciona Facturas para ${esc(soc.nombre)} y las otras sociedades de afuera.</p></div></div>
    <div class="panel"><div class="panel-titulo"><h2>El recorrido de una factura</h2></div>
      <ol class="pasos-guia">${PASOS_GUIA_EXT.map(([ic, t, d], i) => `<li><span class="num-paso">${ICO[ic] || ICO.doc}<b>${i + 1}</b></span><div><div class="t">${esc(t)}</div><p>${esc(d)}</p></div></li>`).join('')}</ol></div>
    <div class="dos" style="margin-top:16px">
      <div class="panel"><div class="panel-titulo"><h2>Cómo revisar una factura</h2></div><div class="panel-pad guia-txt">
        <p><b>1. Mirá el recuadro de arriba.</b> Dice qué falta. Lo más común la primera vez: elegir el proveedor o confirmar la cuenta.</p>
        <p><b>2. Compará con el PDF</b> (a la izquierda) y corregí lo que haga falta. Debajo de los importes se indica si cierran con el total.</p>
        <p><b>3. Tocá “Guardar y controlar”.</b> Si pasa todos los controles queda “Lista para Shares”. Con “Anterior / Siguiente” pasás a la próxima de la lista.</p>
        <p><b>Número de la factura:</b> Shares lo pide como en Argentina (punto de venta y número). Si la factura dice 123/2026, va serie 2026 y número 123.</p>
        <p><b>¿No corresponde?</b> “Rechazar” la saca del circuito con un motivo (queda registrada y se puede reabrir).</p></div></div>
      <div class="panel"><div class="panel-titulo"><h2>Qué significa cada motivo</h2></div><div class="panel-pad guia-txt">
        <p><b>Proveedor sin identificar:</b> no está en la lista de Shares de la sociedad con ese identificador. Elegilo o poné su número de Shares; si no existe, hay que darlo de alta en Shares.</p>
        <p><b>Falta la cuenta:</b> elegí la cuenta contable. Después la app usa la que más usa ese proveedor en Shares.</p>
        <p><b>No cuadra:</b> los importes no suman el total. Revisalos contra el PDF.</p>
        <p><b>Ya está en Shares / Duplicada:</b> ya se cargó antes. Rechazala.</p>
        <p><b>IVA o retención pendiente de Shares:</b> IVA reducido (10%, 5%, 4%), ritenuta, IRPF o sconto. Falta que Shares confirme cómo se informan: queda frenada hasta que respondan, no se pierde.</p></div></div>
    </div>
    <div class="panel panel-pad guia-txt" style="margin-top:16px">
      <p><b>Sociedad:</b> arriba a la derecha elegís con qué sociedad trabajás. Todo lo que ves y cargás es de esa sociedad, en su moneda.</p>
      <p><b>Pagos:</b> en la agenda y las propuestas se usa el <b>IBAN</b> del proveedor: lo lee la IA de la factura o se carga a mano en Proveedores. Si no coinciden, la propuesta lo marca.</p>
      <p><b>Buscar:</b> <kbd>Ctrl</kbd> <kbd>K</kbd> desde cualquier pantalla. Un número abre esa factura (ej. 14).</p>
      <p><b>Consultas:</b> contabilidad@luccianos.com.ar</p>
    </div>`;
}

// ---- Configuración de la sociedad (mismas pestañas que Argentina: Salud, Cuentas, Gasto en IA, Auditoría) ----
async function vistaExtConfig(el) {
  if (!puede('admin')) throw new Error('Necesitás rol administrador.');
  const tabs = [['salud', 'Salud', extCfgSalud], ['cuentas', 'Cuentas', extCfgCuentas], ['gasto', 'IA', adminGastoIA], ['auditoria', 'Auditoría', adminAuditoria]];
  let t0 = sessionStorage.getItem('ext_cfg_tab'); sessionStorage.removeItem('ext_cfg_tab');
  if (!t0) try { t0 = sessionStorage.getItem('cfg_tab:ext'); } catch { /* sin storage */ }
  el.innerHTML = `<div class="encabezado"><div><h1>Configuración</h1><p>${esc(socActual().nombre)}: conexiones, plan de cuentas, inteligencia artificial y auditoría.</p></div></div>
    <div class="panel"><div class="tabs" id="atabs">${tabs.map(([k, t]) => `<button data-t="${k}">${t}</button>`).join('')}</div><div id="acont" class="panel-pad"></div></div>`;
  const ir = async (k) => {
    try { sessionStorage.setItem('cfg_tab:ext', k); } catch { /* sin storage */ }
    $$('#atabs button').forEach(b => b.classList.toggle('activo', b.dataset.t === k));
    $('#acont').innerHTML = '<span class="cargando"></span>';
    try { await tabs.find(x => x[0] === k)[2]($('#acont')); } catch (e) { $('#acont').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  };
  $$('#atabs button').forEach(b => b.onclick = () => ir(b.dataset.t));
  ir(tabs.some(x => x[0] === t0) ? t0 : 'salud');
}
async function extCfgSalud(el) {
  const s = await api('/api/ext/salud?pais=' + S.soc);
  const p = s.padron || {}, im = s.impagas;
  const armando = p.estado && !['completo', 'sin_armar'].includes(p.estado);
  el.innerHTML = saludHtml([
    { titulo: 'Conexiones', filas: [
      { ok: s.shares, t: 'Shares', det: 'Mismo usuario que Argentina; las consultas van con esta sociedad' },
      { ok: s.gemini, t: 'Lectura con IA', det: `${s.lectura_al_instante ? 'Al instante' : 'Cada 5 minutos (falta crear la cola en Cloudflare)'} · ${s.cola_lectura?.fila || 0} en la fila · este mes ${plu(s.gasto_ia_mes.lecturas, 'lectura', 'lecturas')}, ${fmtUSD(s.gasto_ia_mes.usd)}`, accion: '<button class="btn btn-chico" data-ir-ia>Ver IA</button>' },
    ] },
    { titulo: 'Datos de Shares', filas: [
      { ok: p.estado === 'completo', txtNo: armando ? 'Armando' : 'Falta', t: 'Padrón de proveedores', det: `${p.proveedores || 0} proveedores${armando ? ` · va por el N.º ${p.proximo_id}, sigue solo cada 5 minutos` : ''}${p.terminado_at ? ' · completo el ' + fmtFH(p.terminado_at) : ''}`,
        accion: `${armando || !p.estado || p.estado === 'sin_armar' ? `<button class="btn btn-chico" id="b-pad">${ICO.refresh}Seguir ahora</button>` : ''}<a class="btn btn-chico" href="#/x/proveedores">Ver</a>`, err: p.error ? 'Último aviso de Shares: ' + esc(p.error) : '' },
      { ok: s.cuentas > 0, t: 'Plan de cuentas', det: s.cuentas ? `${s.cuentas} cuentas` : 'Todavía no hay cuentas de esta sociedad', accion: `<button class="btn btn-chico" id="b-cta">${ICO.refresh}Actualizar</button>`, err: s.cuentas_error ? `Último intento (${fmtFH(s.cuentas_error.at)}): ${esc(s.cuentas_error.error)}` : '' },
      { ok: !!im?.at, t: 'Impagas', det: im?.at ? `${im.impagas ?? 0} impagas · actualizadas ${fmtFH(im.at)} · se actualizan automáticamente cada 30 minutos` : 'Todavía no se consultaron', accion: `<button class="btn btn-chico" id="b-imp">${ICO.refresh}Consultar ahora</button>`, err: s.impagas_error?.error ? `Último intento (${fmtFH(s.impagas_error.at)}): ${esc(s.impagas_error.error)}` : '' },
    ] },
    { titulo: 'Sociedad', filas: [
      { ok: true, t: esc(s.pais_nombre), det: `Moneda ${esc(s.moneda)} · IVA general ${s.iva_general != null ? s.iva_general + '%' : 'no aplica'} · identificador fiscal: ${esc(s.id_fiscal || '—')}` },
    ] },
  ], `Versión ${esc(s.version)}`);
  $$('[data-ir-ia]', el).forEach(b => b.onclick = () => $('#atabs button[data-t="gasto"]')?.click());
  $('#b-cta', el).onclick = () => conBoton($('#b-cta', el), async () => { try { const c = await cuentasExtF(true); toast(`${c.length} cuentas traídas de Shares`); } finally { extCfgSalud(el); } });
  if ($('#b-pad', el)) $('#b-pad', el).onclick = () => conBoton($('#b-pad', el), async () => { await api('/api/ext/padron', { method: 'POST', body: { pais: S.soc, modo: 'seguir' } }); toast('Siguiendo con el padrón en segundo plano'); setTimeout(() => { if ($('#b-pad', el)) extCfgSalud(el); }, 20000); });
  $('#b-imp', el).onclick = () => conBoton($('#b-imp', el), async () => { const r = await api('/api/pagos/sincronizar', { method: 'POST' }); toast(r.mensaje || 'Consultando'); setTimeout(() => { if ($('#b-imp', el)) extCfgSalud(el); }, 15000); });
}
async function extCfgCuentas(el) {
  const r = await api('/api/pagos/cuentas');
  el.innerHTML = `<div class="acciones" style="margin-bottom:12px"><button class="btn" id="b-cta">${ICO.refresh}Actualizar desde Shares</button><a class="btn btn-ghost" href="#/pagos-ajustes">${ICO.sliders}Categorías de pago</a></div>
    <p class="small muted">El plan de cuentas de ${esc(socActual().nombre)} sale de Shares y se renueva automáticamente cada día. La categoría (Gastos, Inversión o Materia prima) agrupa los pagos en la aprobación del Director; se cambia en “Categorías de pago”.</p>
    <div id="ret-ext"></div>
    <div class="filtros"><div class="campo ancho"><label for="qc">Buscar</label><input id="qc" placeholder="Código o nombre de la cuenta"></div></div>
    <div class="tabla-wrap"><table><thead><tr><th>Código</th><th>Cuenta</th><th>Categoría de pago</th></tr></thead><tbody id="tbc"></tbody></table></div>`;
  // Italia y España: cuenta de la ritenuta / IRPF y del sconto (Shares los recibe como ítems propios)
  if (/^(ITA|ESP)/.test(S.soc)) {
    try {
      const actual = (await api('/api/ext/cuentas-retencion?pais=' + S.soc, { fresco: true })).cuentas || {};
      const sug = (rx) => r.cuentas.find(c => rx.test(c.denominacion))?.codigo_concepto;
      const opts = (sel, rx) => `<option value="">Elegí la cuenta…</option>${r.cuentas.map(c => `<option value="${c.codigo_concepto}" ${Number(sel) === Number(c.codigo_concepto) ? 'selected' : ''}>${c.codigo_concepto} · ${esc(c.denominacion)}${!sel && c.codigo_concepto === sug(rx) ? ' (parece esta)' : ''}</option>`).join('')}`;
      const RX_RIT = /RITENUT|IRPF|RETENC/i, RX_SCO = /SCONT|DESCUENT|ABBUON/i;
      $('#ret-ext', el).innerHTML = `<div class="panel panel-pad" style="margin-bottom:14px"><b>Retención y descuento de ${esc(socActual().nombre)}</b>
        <p class="small muted" style="margin:4px 0 10px">Cuando una factura trae ritenuta / IRPF o sconto, Shares los recibe cada uno con su cuenta. Elegí las que usan en el sistema.</p>
        <div class="fila"><div class="campo"><label for="c-rit">Ritenuta / IRPF</label><select id="c-rit">${opts(actual.ritenuta, RX_RIT)}</select></div>
        <div class="campo"><label for="c-sco">Sconto (descuento)</label><select id="c-sco">${opts(actual.sconto, RX_SCO)}</select></div></div></div>`;
      const guardar = async () => {
        await api('/api/ext/cuentas-retencion', { method: 'PUT', body: { pais: S.soc, ritenuta: Number($('#c-rit', el).value) || null, sconto: Number($('#c-sco', el).value) || null } }); toast('Guardado');
      };
      $('#c-rit', el).onchange = () => guardar().catch(e => toast(e.message, true));
      $('#c-sco', el).onchange = () => guardar().catch(e => toast(e.message, true));
    } catch (e) { /* sin permiso de administración: no se muestra */ }
  }
  const pintar = () => {
    const q = $('#qc', el).value.trim().toLowerCase();
    const ls = r.cuentas.filter(c => !q || String(c.codigo_concepto).includes(q) || String(c.denominacion).toLowerCase().includes(q));
    $('#tbc', el).innerHTML = ls.length ? ls.map(c => `<tr><td class="mono">${c.codigo_concepto}</td><td>${esc(c.denominacion)}</td><td>${dotCat(c.efectiva)}${esc(nomCat(c.efectiva))}${c.categoria ? '' : ' <span class="muted small">(sugerida)</span>'}</td></tr>`).join('') : '<tr><td colspan="3" class="vacio">Sin cuentas.</td></tr>';
  };
  $('#qc', el).oninput = pintar;
  $('#b-cta', el).onclick = () => conBoton($('#b-cta', el), async () => { await cuentasExtF(true); toast('Plan de cuentas actualizado'); extCfgCuentas(el); });
  pintar();
}

// ---- Pestaña IA (Configuración, en Argentina y en cada sociedad): bloque común iaHtml + gasto de Facturas por sociedad ----
async function adminGastoIA(el, fresco = false) {
  const r = await api('/api/admin/gasto-ia?meses=6' + (fresco ? '&fresco=1' : ''));
  const socs = [...r.sociedades].sort((a, b) => a.soc === 'ARGENTINA' ? -1 : b.soc === 'ARGENTINA' ? 1 : String(a.nombre).localeCompare(b.nombre));
  el.innerHTML = iaHtml(r.gemini, {
    porSociedad: socs.map(s => ({ nombre: s.nombre, meses: s.meses })),
    extras: [['Esperando lectura', String(r.cola?.fila || 0)], ['Leyéndose', String(r.cola?.leyendo || 0)], r.pausa_hasta ? ['Lectura en pausa hasta', r.pausa_hasta] : null],
  }) + `<p class="small muted" style="margin-top:6px">Por sociedad: cada factura de afuera anota lo que costó leerla; Argentina es el total de Facturas menos lo de afuera. <a href="#" id="b-ia-act">Actualizar ahora</a></p>`;
  iaConectar(el);
  $('#b-ia-act', el).onclick = (e) => { e.preventDefault(); adminGastoIA(el, true); };
}

async function vistaExtFactura(el, id) {
  const r = await api('/api/ext/facturas/' + id);
  if (r.factura.pais !== S.soc) {   // link de otra sociedad: se cambia sola si la persona la tiene
    if ((S.socs || []).some(s => s.sigla === r.factura.pais)) { S.soc = r.factura.pais; try { localStorage.setItem('facturas_soc', S.soc); } catch { } return router(); }
    throw new Error('Esta factura es de otra sociedad.');
  }
  pintarFacturaExt(el, r);
  cargarPdf(id, 1, `/api/ext/facturas/${id}/pdf`);
}
// 2.24.5: la cuenta de la ritenuta / IRPF o del sconto se elige ahí mismo en la factura (queda guardada para la sociedad)
const RX_RET = { ritenuta: /RITENUT|IRPF|RETENC/i, sconto: /SCONT|DESCUENT|ABBUON/i };
function selRetencion(tipo, cuentas) {
  const sug = cuentas.find(c => RX_RET[tipo].test(c.denominacion))?.codigo_concepto;
  const lista = [...cuentas].sort((a, b) => (b.codigo_concepto === sug) - (a.codigo_concepto === sug));
  return `<div class="campo" style="margin-top:8px"><label for="sel-ret-${tipo}">Cuenta de Shares ${tipo === 'sconto' ? 'del descuento (sconto)' : 'de la retención (ritenuta / IRPF)'}</label>
    <select id="sel-ret-${tipo}" data-ret="${tipo}"><option value="">Elegí la cuenta…</option>${lista.map(c => `<option value="${c.codigo_concepto}">${c.codigo_concepto} · ${esc(c.denominacion)}${c.codigo_concepto === sug ? ' (parece esta)' : ''}</option>`).join('')}</select></div>`;
}
function pintarFacturaExt(el, r) {
  const f = r.factura, d = r.datos || { comprobante: {}, emisor: {}, importes: { gravado: [] } };
  const c = d.comprobante || {}, im = d.importes || {}, av = d.avisos || [];
  const editable = S.user.rol !== 'consulta' && ['ext_recibida', 'ext_revisar', 'ext_lista', 'ext_error'].includes(f.estado);
  const dis = editable ? '' : 'disabled';
  const nombre = d.proveedor?.razon_social || d.emisor?.razon_social || f.archivo_nombre || 'Factura';
  const bloquean = av.filter(a => a.bloquea), avisos = av.filter(a => !a.bloquea);
  const mon = c.moneda || f.moneda || '';
  const leyendo = ['ext_recibida', 'ext_leyendo'].includes(f.estado);
  const pc = posCola(f.id), volver = /^#\/x\/(bandeja|shares|facturas)$/.test(sessionStorage.getItem('ext_volver') || '') ? sessionStorage.getItem('ext_volver') : '#/x/facturas';

  let tarea = '';
  if (leyendo) tarea = `<section class="tarea"><div class="panel-titulo"><h2>Se está leyendo</h2>${badgeExt(f.estado)}</div><div class="cuerpo"><p>La IA la está leyendo: suele tardar unos segundos. Esta pantalla se actualiza automáticamente; también podés cerrarla y volver después.${f.error_proceso ? '<br><span class="small muted">Último intento: ' + esc(f.error_proceso) + '</span>' : ''}</p></div></section>`;
  else if (f.estado === 'ext_rechazada') tarea = `<section class="tarea critica"><div class="panel-titulo"><h2>Rechazada</h2></div><div class="cuerpo"><p>${esc(f.rechazo_motivo || 'Sin motivo registrado.')}</p></div></section>`;
  else if (f.estado === 'ext_cargada') tarea = `<section class="tarea bien"><div class="panel-titulo"><h2>Cargada en Shares</h2>${f.shares_ref ? `<span class="badge b-ok">Ref. ${esc(f.shares_ref)}</span>` : ''}</div><div class="cuerpo"><p>Completó el circuito.</p></div></section>`;
  else if (f.estado === 'ext_error') tarea = `<section class="tarea critica"><div class="panel-titulo"><h2>Shares no la aceptó</h2></div><div class="cuerpo"><p>${esc(r.shares_respuesta?.body?.message || JSON.stringify(r.shares_respuesta?.body || {}).slice(0, 300))}</p><p class="small muted">Corregí lo que haga falta y volvé a enviarla.</p></div></section>`;
  else if (bloquean.length) tarea = `<section class="tarea ${bloquean.some(a => !/PENDIENTE/.test(a.cod)) ? 'critica' : ''}"><div class="panel-titulo"><h2>${bloquean.length === 1 ? 'Pendiente: ' + esc((MOTIVOS_EXT[bloquean[0].cod] || bloquean[0].cod).toLowerCase()) : bloquean.length + ' cosas para resolver'}</h2></div>
      <div class="cuerpo">${bloquean.map(a => `<div class="excepcion ${/PENDIENTE/.test(a.cod) ? 'normal' : 'critica'}"><div class="txt"><div><b>${esc(MOTIVOS_EXT[a.cod] || a.cod)}</b></div><div class="small">${esc(a.cod === 'CUENTA_RETENCION' && editable ? a.txt.replace(/elegí en Configuración → Cuentas/, 'elegí acá abajo') : a.txt)}</div>${a.cod === 'CUENTA_RETENCION' && editable ? selRetencion(/^Tiene sconto/.test(a.txt) ? 'sconto' : 'ritenuta', r.cuentas || []) : ''}</div></div>`).join('')}</div></section>`;
  else if (f.estado === 'ext_lista') tarea = `<section class="tarea bien"><div class="panel-titulo"><h2>Todo en orden</h2><span class="badge b-ok">Lista para Shares</span></div><div class="cuerpo"><p>Pasó todos los controles. Mirá la cuenta y ${puede('aprobador') ? 'enviala a Shares.' : 'un aprobador la envía a Shares.'}</p></div></section>`;

  const cuentasOpt = (r.cuentas || []).map(x => `<option value="${x.codigo_concepto}" ${Number(d.imputacion?.codigo_concepto) === x.codigo_concepto ? 'selected' : ''}>${x.codigo_concepto} — ${esc(x.denominacion)}</option>`).join('');
  const filaG = (g = {}) => `<div class="fila g-fila"><div class="campo"><label>IVA %</label><input name="g_alic" inputmode="decimal" value="${esc(g.alicuota ?? '')}" ${dis}></div><div class="campo"><label>Base imponible</label><input name="g_neto" inputmode="decimal" value="${g.neto != null ? fmtNum.format(g.neto) : ''}" ${dis}></div><div class="campo"><label>IVA</label><input name="g_iva" inputmode="decimal" value="${g.iva != null ? fmtNum.format(g.iva) : ''}" ${dis}></div>${editable ? `<button type="button" class="ibtn" data-quitar-g title="Quitar" aria-label="Quitar">${ICO.x}</button>` : ''}</div>`;
  const inpN = (name, v) => `<input name="${name}" inputmode="decimal" value="${v ? fmtNum.format(v) : ''}" ${dis}>`;

  const bots = [];
  if (editable && !leyendo) bots.push(`<button class="btn btn-acento" id="b-guardar">${ICO.check}Guardar y controlar</button>`);
  if (['ext_lista', 'ext_error'].includes(f.estado) && puede('aprobador')) bots.push(`<button class="btn btn-negro" id="b-enviar">${ICO.send}${f.estado === 'ext_error' ? 'Reintentar envío' : 'Enviar a Shares'}</button>`);
  if (editable && !leyendo) bots.push(`<button class="btn" id="b-releer">${ICO.refresh}Volver a leer</button>`);
  if (editable) bots.push(`<button class="btn btn-rojo" id="b-rechazar">Rechazar</button>`);
  if (f.estado === 'ext_rechazada' && puede('aprobador')) bots.push(`<button class="btn" id="b-reabrir">${ICO.refresh}Reabrir</button>`);

  el.innerHTML = `
  <div class="encabezado" style="margin-bottom:16px">
    <div class="navfact"><a class="btn btn-ghost btn-chico" href="${esc(volver)}">${ICO.back}${esc({ '#/x/bandeja': 'Para revisar', '#/x/shares': 'Enviar a Shares' }[volver] || 'Todas las facturas')}</a><span class="tag mono">#${f.id}</span>${pc.i >= 0 ? `<span class="tag">${pc.i + 1} de ${pc.n}</span>` : ''}</div>
    ${pc.i >= 0 ? `<div class="acciones"><button class="btn btn-chico" id="b-ant" ${pc.ant ? '' : 'disabled'}>${ICO.back}Anterior</button><button class="btn btn-chico" id="b-sig" ${pc.sig ? '' : 'disabled'}>Siguiente ${ICO.arrow}</button></div>` : ''}
  </div>
  <div class="detalle">
    <div class="visor" id="visor" aria-label="PDF de la factura"><div class="vacio"><span><span class="cargando"></span> Cargando PDF…</span></div></div>
    <div class="lado" id="lado">
      <section class="panel ficha">
        <div class="fila1">${badgeExt(f.estado)}${d.lectura?.modelo ? `<span class="tag">${ICO.sparkle}Leída con IA</span>` : ''}</div>
        <h2>${esc(nombre)}</h2>
        <div class="meta">${d.emisor?.id_fiscal ? `<span class="mono">${esc(d.emisor.id_fiscal)}</span>` : ''}<span>${c.tipo === 'NC' ? 'Nota de crédito' : 'Factura'} ${esc(c.numero_original || nroExt({ pto_vta: c.pto_vta, numero: c.numero }))}</span>${c.fecha_emision ? `<span>Emitida ${fmtF(c.fecha_emision)}</span>` : ''}<span>${esc(f.mail_from || 'Carga manual')} · ${fmtFH(f.recibido_at)}</span>${f.shares_ref ? `<span>Ref. Shares <b class="mono">${esc(f.shares_ref)}</b></span>` : ''}</div>
        <div class="total"><b>${monExt(im.total ?? f.total, mon)}</b>${c.fecha_vto_pago ? `<span class="tag">${ICO.clock}Vence ${fmtF(c.fecha_vto_pago)}</span>` : ''}</div>
      </section>
      ${tarea}
      ${avisos.length ? `<section class="panel"><ul class="controles">${avisos.map(a => `<li class="aviso"><span class="ck aviso">${ICO.info}</span><div><div class="t">${esc(MOTIVOS_EXT[a.cod] || a.cod)}</div><div class="d">${esc(a.txt)}</div></div></li>`).join('')}</ul></section>` : ''}
      <section class="panel panel-pad">
      <form id="f-ext" autocomplete="off">
        <div class="seccion"><h3>Proveedor</h3>
          <div id="prov-actual">${d.proveedor?.id ? `<div class="prov-elegido"><div><b>${esc(d.proveedor.razon_social)}</b><small class="mono">N.º Shares ${d.proveedor.id}${d.proveedor.cuit ? ' · ' + esc(d.proveedor.cuit) : ''}</small></div>${editable ? `<button type="button" class="btn btn-chico" id="b-cambiar-prov">Cambiar</button>` : ''}</div>` : `<p class="small muted" style="margin:0 0 8px">${d.emisor?.razon_social ? `En la factura: <b>${esc(d.emisor.razon_social)}</b>${d.emisor.id_fiscal ? ' · ' + esc(d.emisor.id_fiscal) : ''}.` : 'Sin proveedor.'}</p>`}</div>
          ${editable ? `<div id="prov-busca" ${d.proveedor?.id ? 'hidden' : ''}>
            ${(d.proveedor_candidatos || []).length ? `<div class="chips" style="margin-bottom:8px">${d.proveedor_candidatos.map(p => `<button type="button" class="btn btn-chico" data-prov="${p.id}">${esc(p.razon_social)} · N.º ${p.id}</button>`).join('')}</div>` : ''}
            <div class="fila"><div class="campo ancho"><label>Buscar en el padrón</label><input id="prov-q" placeholder="Nombre o identificador fiscal"></div><div class="campo"><label>O su N.º en Shares</label><input id="prov-num" inputmode="numeric" placeholder="Ej. 17"></div></div>
            <div id="prov-res" class="prov-res"></div></div>` : ''}
        </div>
        <div class="seccion"><h3>Comprobante</h3>
          <div class="fila"><div class="campo"><label>Tipo</label><select name="tipo" ${dis}><option value="F">Factura</option><option value="NC" ${c.tipo === 'NC' ? 'selected' : ''}>Nota de crédito</option></select></div>
            <div class="campo"><label>Número en la factura</label><input name="numero_original" value="${esc(c.numero_original || '')}" ${dis}></div></div>
          <div class="fila"><div class="campo"><label>Serie / punto de venta</label><input name="pto_vta" inputmode="numeric" value="${esc(c.pto_vta ?? '')}" ${dis}></div>
            <div class="campo"><label>Número (para Shares)</label><input name="numero" inputmode="numeric" value="${esc(c.numero ?? '')}" ${dis}></div></div>
          <div class="ayuda" style="margin:-4px 0 10px">Shares pide punto de venta y número como en Argentina: si el número es 123/2026, va serie 2026 y número 123.</div>
          <div class="fila"><div class="campo"><label>Emisión</label><input type="date" name="fecha_emision" value="${esc(c.fecha_emision || '')}" ${dis}></div>
            <div class="campo"><label>Vencimiento</label><input type="date" name="fecha_vto_pago" value="${esc(c.fecha_vto_pago || '')}" ${dis}></div>
            <div class="campo"><label>Moneda</label><input name="moneda" maxlength="3" value="${esc(mon)}" ${dis}></div></div>
        </div>
        <div class="seccion"><h3>Importes</h3>
          <div id="g-filas">${(im.gravado || []).map(filaG).join('') || (String(S.soc).startsWith('USA') ? '' : filaG())}</div>
          ${editable ? `<button type="button" class="btn btn-chico btn-ghost" id="b-mas-g">+ Otra alícuota</button>` : ''}
          <div class="fila"><div class="campo"><label>${String(S.soc).startsWith('USA') ? 'Subtotal (sin sales tax)' : 'No gravado / exento'}</label>${inpN('no_gravado', im.no_gravado)}</div><div class="campo"><label>${String(S.soc).startsWith('USA') ? 'Sales tax y otros' : 'Otros impuestos (bollo…)'}</label>${inpN('otros', im.otros)}</div></div>
          <div class="fila"><div class="campo"><label>Retención (ritenuta / IRPF)</label>${inpN('ritenuta', im.ritenuta)}</div><div class="campo"><label>Descuento (sconto)</label>${inpN('sconto', im.sconto)}</div><div class="campo"><label><b>Total</b></label>${inpN('total', im.total)}</div></div>
          <div class="small" id="cuadre"></div>
        </div>
        <div class="seccion"><h3>Imputación</h3>
          <div class="campo"><label>Cuenta contable ${d.imputacion?.origen ? `<span class="muted small">· ${esc({ shares: 'la que usa en Shares', ia: 'sugerida por la IA', manual: 'elegida a mano' }[d.imputacion.origen] || '')}</span>` : ''}</label><select name="codigo_concepto" ${dis}><option value="">Elegí la cuenta…</option>${cuentasOpt}</select></div>
          ${d.ia?.motivo_cuenta && d.imputacion?.origen === 'ia' ? `<div class="ayuda" style="margin:-4px 0 10px">${esc(d.ia.motivo_cuenta)}</div>` : ''}
          <div class="campo"><label>Observaciones para Shares</label><input name="observaciones" maxlength="150" value="${esc(d.envio?.observaciones || '')}" ${dis} placeholder="Opcional"></div>
          ${d.detalle_resumen ? `<p class="small muted" style="margin:0">Qué se factura: ${esc(d.detalle_resumen)}</p>` : ''}
        </div>
      </form>
      ${bots.length ? `<div class="acciones" style="margin-top:14px">${bots.join('')}</div>` : ''}
      </section>
      ${leyendo ? '' : seccionRenglonesExt(r, editable)}
    </div>
  </div>`;
  conectarFacturaExt(el, r);
  conectarRenglonesExt(el, r, editable);
}
// ---- 2.24.0: renglones de la factura y reparto entre cuentas ----
function cuentaNombre(r, cod) { const c = (r.cuentas || []).find(x => Number(x.codigo_concepto) === Number(cod)); return c ? `${c.codigo_concepto} — ${c.denominacion}` : String(cod || '—'); }
function seccionRenglonesExt(r, editable) {
  const d = r.datos || {}, est = d.renglones_estado, lista = d.renglones_ia?.renglones || [];
  const mon = d.comprobante?.moneda || r.factura.moneda || '';
  let cuerpo;
  if (!est) return '';
  if (['pendiente', 'leyendo'].includes(est)) cuerpo = `<p class="small muted" style="margin:0"><span class="cargando"></span> Leyendo los renglones de la factura (en las largas puede tardar unos minutos). Se actualiza automáticamente.</p>`;
  else if (['error', 'fallo'].includes(est)) cuerpo = `<p class="small" style="margin:0 0 8px">No se pudieron leer los renglones${d.renglones_error ? ': ' + esc(d.renglones_error) : ''}.</p>${editable ? '<button class="btn btn-chico" id="b-rg-releer">Volver a leer los renglones</button>' : ''}`;
  else {
    const gen = d.imputacion?.codigo_concepto;
    const rep = d.reparto?.activo ? (d.reparto.cuentas || []) : [];
    const porCta = new Map();
    lista.forEach((x, i) => { const c = Number(rep[i]) || gen || 0; const p = porCta.get(c) || { n: 0, imp: 0 }; p.n++; p.imp += Number(x.importe) || 0; porCta.set(c, p); });
    cuerpo = `<p class="small muted" style="margin:0 0 8px">${plu(lista.length, 'renglón leído', 'renglones leídos')}. Se usan para repartir la factura entre cuentas y los toma Costos (no vuelve a leer el PDF).</p>
      ${d.reparto?.activo ? `<div class="tabla-wrap"><table><thead><tr><th>Cuenta</th><th class="num">Renglones</th><th class="num">Importe</th></tr></thead><tbody>${[...porCta].map(([c, p]) => `<tr><td>${esc(cuentaNombre(r, c))}</td><td class="num">${p.n}</td><td class="num">${monExt(p.imp, mon)}</td></tr>`).join('')}</tbody></table></div>`
        : `<p class="small" style="margin:0 0 8px">Va todo a la cuenta ${esc(cuentaNombre(r, gen))}.</p>`}
      <div class="acciones" style="margin-top:10px"><button class="btn btn-chico ${d.reparto?.activo ? '' : 'btn-acento'}" id="b-rg-ver">${editable ? (d.reparto?.activo ? 'Ver y cambiar el reparto' : 'Repartir por renglones') : 'Ver renglones'}</button></div>`;
  }
  return `<section class="panel panel-pad" style="margin-top:14px"><div class="panel-titulo" style="padding:0 0 8px;border:0"><h2 style="font-size:15px">Renglones</h2></div>${cuerpo}</section>`;
}
function conectarRenglonesExt(el, r, editable) {
  const d = r.datos || {}, f = r.factura;
  if (['pendiente', 'leyendo'].includes(d.renglones_estado)) setTimeout(async () => { if (location.hash === '#/x/factura/' + f.id && document.body.contains(el)) { const n = await api('/api/ext/facturas/' + f.id).catch(() => null); if (n && n.datos?.renglones_estado !== d.renglones_estado) router(); else if (n) conectarRenglonesExt(el, n, editable); } }, 15000);
  const br = $('#b-rg-releer', el);
  if (br) br.onclick = () => conBoton(br, async () => { await api('/api/ext/facturas/' + f.id, { method: 'PUT', body: { releer_renglones: true } }); toast('Se vuelven a leer los renglones'); router(); });
  const bv = $('#b-rg-ver', el);
  if (bv) bv.onclick = () => modalRepartoExt(r, editable);
}
function modalRepartoExt(r, editable) {
  const d = r.datos || {}, f = r.factura, lista = d.renglones_ia?.renglones || [];
  const gen = Number(d.imputacion?.codigo_concepto) || null;
  const mon = d.comprobante?.moneda || f.moneda || '';
  const cts = lista.map((_, i) => Number((d.reparto?.cuentas || [])[i]) || null);
  let activo = !!d.reparto?.activo || !d.reparto;
  const sel = new Set(); let ultimo = null;
  const opts = `<option value="">Cuenta general${gen ? ' (' + esc(cuentaNombre(r, gen)) + ')' : ''}</option>` + (r.cuentas || []).map(x => `<option value="${x.codigo_concepto}">${x.codigo_concepto} — ${esc(x.denominacion)}</option>`).join('');
  modal(`<h2>Renglones de la factura</h2>
    <p class="muted small" style="margin-top:-4px">Tildá los renglones (Shift + clic para un rango), elegí la cuenta y tocá <b>Asignar</b>. La app recuerda la cuenta de cada producto de este proveedor y la propone la próxima vez; siempre se puede cambiar.</p>
    ${editable ? `<label class="check" style="margin-bottom:10px"><input type="checkbox" id="rg-activo" ${activo ? 'checked' : ''}> Repartir esta factura entre varias cuentas</label>` : ''}
    <div class="fila" style="align-items:flex-end"><div class="campo ancho"><label for="rg-q">Buscar</label><input id="rg-q" placeholder="Producto o código"></div>
      ${editable ? `<div class="campo ancho"><label for="rg-cta">Cuenta para los tildados</label><select id="rg-cta">${opts}</select></div><div class="campo"><button class="btn" id="rg-asignar" disabled>Asignar</button></div>` : ''}</div>
    <div class="tabla-wrap tabla-scroll" style="max-height:52vh"><table><thead><tr>${editable ? '<th><input type="checkbox" id="rg-todos" aria-label="Tildar todos los visibles"></th>' : ''}<th>#</th><th>Producto</th><th class="num">Cantidad</th><th class="num">Importe</th><th>Cuenta</th></tr></thead><tbody id="rg-tb"></tbody></table></div>
    <div id="rg-resumen" class="small" style="margin-top:10px"></div>
    ${editable ? '<div class="acciones" style="margin-top:12px;justify-content:flex-end"><button class="btn btn-acento" id="rg-guardar">Guardar reparto</button></div>' : ''}`, {
    ancho: true,
    alMontar: (m, cerrar) => {
      const visibles = () => { const q = ($('#rg-q', m).value || '').toLowerCase(); return lista.map((x, i) => i).filter(i => !q || `${lista[i].descripcion} ${lista[i].codigo || ''}`.toLowerCase().includes(q)); };
      const pintar = () => {
        const vis = visibles();
        $('#rg-tb', m).innerHTML = vis.map(i => { const x = lista[i]; const c = cts[i];
          return `<tr data-i="${i}" class="${sel.has(i) ? 'sel' : ''} ${editable ? 'click' : ''}">${editable ? `<td><input type="checkbox" ${sel.has(i) ? 'checked' : ''}></td>` : ''}<td class="mono">${i + 1}</td>
            <td>${esc(x.descripcion)}${x.codigo ? `<small class="sub-celda mono">${esc(x.codigo)}</small>` : ''}</td><td class="num">${x.cantidad != null ? fmtNum.format(x.cantidad) : ''} ${esc(x.unidad || '')}</td>
            <td class="num ${Number(x.importe) < 0 ? 'txt-neg' : ''}">${x.importe != null ? monExt(x.importe, mon) : '—'}</td><td class="small">${c ? esc(cuentaNombre(r, c)) : '<span class="muted">General</span>'}</td></tr>`; }).join('') || '<tr><td colspan="6" class="vacio">Nada para mostrar.</td></tr>';
        const porCta = new Map();
        lista.forEach((x, i) => { const c = (activo && cts[i]) || gen || 0; porCta.set(c, (porCta.get(c) || 0) + (Number(x.importe) || 0)); });
        $('#rg-resumen', m).innerHTML = (activo ? [...porCta].map(([c, v]) => `<b>${esc(cuentaNombre(r, c))}</b>: ${monExt(v, mon)}`).join(' · ') : `Todo a ${esc(cuentaNombre(r, gen))}`) + (sel.size ? ` · <span class="muted">${plu(sel.size, 'tildado', 'tildados')}</span>` : '');
        if ($('#rg-asignar', m)) $('#rg-asignar', m).disabled = !sel.size || !activo;
        $$('#rg-tb tr[data-i]', m).forEach(tr => tr.onclick = (e) => {
          if (!editable) return;
          const i = Number(tr.dataset.i);
          if (e.shiftKey && ultimo != null) { const v = visibles(); const a = v.indexOf(ultimo), b = v.indexOf(i); const [lo, hi] = a < b ? [a, b] : [b, a]; for (let k = lo; k <= hi; k++) sel.add(v[k]); }
          else if (sel.has(i)) sel.delete(i); else sel.add(i);
          ultimo = i; pintar();
        });
      };
      $('#rg-q', m).oninput = pintar;
      if (editable) {
        $('#rg-activo', m).onchange = (e) => { activo = e.target.checked; pintar(); };
        $('#rg-todos', m).onchange = (e) => { visibles().forEach(i => e.target.checked ? sel.add(i) : sel.delete(i)); pintar(); };
        $('#rg-asignar', m).onclick = () => { const v = Number($('#rg-cta', m).value) || null; sel.forEach(i => { cts[i] = v; }); sel.clear(); pintar(); };
        $('#rg-guardar', m).onclick = () => conBoton($('#rg-guardar', m), async () => {
          await api('/api/ext/facturas/' + f.id, { method: 'PUT', body: { reparto: { activo, cuentas: cts } } });
          cerrar(); toast(activo ? 'Reparto guardado: la próxima factura de este proveedor lo propone automáticamente' : 'Va todo a la cuenta general'); router();
        });
      }
      pintar();
    },
  });
}

function conectarFacturaExt(el, r) {
  const f = r.factura, form = $('#f-ext', el);
  const pc = posCola(f.id);
  if ($('#b-ant', el)) $('#b-ant', el).onclick = () => { if (pc.ant) location.hash = '#/x/factura/' + pc.ant; };
  if ($('#b-sig', el)) $('#b-sig', el).onclick = () => { if (pc.sig) location.hash = '#/x/factura/' + pc.sig; };
  const recargar = () => router();
  const leer = () => {
    const nums = (n) => $$(`[name="${n}"]`, form).map(i => numAR(i.value));
    const al = $$('[name="g_alic"]', form).map(i => Number(String(i.value).replace(',', '.')) || 0), ne = nums('g_neto'), iv = nums('g_iva');
    const gravado = al.map((a, i) => ({ alicuota: a, neto: ne[i], iva: iv[i] })).filter(g => g.neto || g.iva);
    const v = (n) => form.elements[n]?.value ?? '';
    return {
      comprobante: { tipo: v('tipo'), numero_original: v('numero_original'), pto_vta: v('pto_vta').trim(), numero: v('numero').trim(), fecha_emision: v('fecha_emision'), fecha_vto_pago: v('fecha_vto_pago'), moneda: v('moneda') },
      importes: { gravado, no_gravado: numAR(v('no_gravado')), otros: numAR(v('otros')), ritenuta: numAR(v('ritenuta')), sconto: numAR(v('sconto')), total: numAR(v('total')) },
      codigo_concepto: v('codigo_concepto') || null, observaciones: v('observaciones'),
    };
  };
  const cuadre = () => {
    const b = leer(), i = b.importes;
    const suma = i.gravado.reduce((a, g) => a + g.neto + g.iva, 0) + i.no_gravado + i.otros - i.sconto;
    const ok = Math.abs(suma - i.total) <= 0.05;
    $('#cuadre', el).innerHTML = i.total ? `<span class="${ok ? 'txt-ok' : 'txt-warn'}">${ok ? '✓ Los importes cuadran con el total' : `Suman ${fmtNum.format(suma)} y el total es ${fmtNum.format(i.total)}`}</span>` : '';
  };
  if (form) { form.oninput = cuadre; cuadre(); }
  const conectarQuitar = () => $$('[data-quitar-g]', el).forEach(b => b.onclick = () => { b.closest('.g-fila').remove(); cuadre(); });
  conectarQuitar();
  if ($('#b-mas-g', el)) $('#b-mas-g', el).onclick = () => {
    const div = document.createElement('div');
    div.innerHTML = `<div class="fila g-fila"><div class="campo"><label>IVA %</label><input name="g_alic" inputmode="decimal"></div><div class="campo"><label>Base imponible</label><input name="g_neto" inputmode="decimal"></div><div class="campo"><label>IVA</label><input name="g_iva" inputmode="decimal"></div><button type="button" class="ibtn" data-quitar-g title="Quitar" aria-label="Quitar">${ICO.x}</button></div>`;
    $('#g-filas', el).appendChild(div.firstChild); conectarQuitar();
  };
  const guardar = async (extra = {}) => {
    const res = await api('/api/ext/facturas/' + f.id, { method: 'PUT', body: { ...leer(), ...extra } });
    S.cnt = null;
    return res;
  };
  const bg = $('#b-guardar', el);
  if (bg) bg.onclick = () => conBoton(bg, async () => { const res = await guardar(); toast(res.estado === 'ext_lista' ? 'Guardada: lista para Shares' : 'Guardada: todavía tiene cosas para resolver', res.estado !== 'ext_lista'); recargar(); });
  $$('[data-ret]', el).forEach(sel => sel.onchange = () => { if (!sel.value) return; conBoton(null, async () => {
    await api('/api/ext/cuentas-retencion', { method: 'PUT', body: { pais: f.pais || S.soc, [sel.dataset.ret]: Number(sel.value) } });
    const res = await guardar(); S.cnt = null;
    toast(res.estado === 'ext_lista' ? 'Cuenta guardada: la factura quedó lista para Shares' : 'Cuenta guardada para las próximas', res.estado !== 'ext_lista'); recargar();
  }).catch(e => toast(e.message, true)); });
  // Proveedor: buscar en el padrón o por número de Shares
  const elegir = (pid) => conBoton(null, async () => { await guardar({ proveedor_id: pid }); toast('Proveedor asignado'); recargar(); });
  $$('[data-prov]', el).forEach(b => b.onclick = () => elegir(Number(b.dataset.prov)));
  if ($('#b-cambiar-prov', el)) $('#b-cambiar-prov', el).onclick = () => { $('#prov-busca', el).hidden = false; $('#prov-q', el).focus(); };
  const pq = $('#prov-q', el);
  if (pq) {
    let deb;
    pq.oninput = () => { clearTimeout(deb); deb = setTimeout(async () => {
      const q = pq.value.trim();
      if (q.length < 2) { $('#prov-res', el).innerHTML = ''; return; }
      const rr = await api(`/api/ext/proveedores?pais=${S.soc}&q=${encodeURIComponent(q)}&limite=12`).catch(() => ({ proveedores: [] }));
      $('#prov-res', el).innerHTML = rr.proveedores.length ? rr.proveedores.map(p => `<button type="button" class="prov-op" data-prov="${p.id}"><b>${esc(p.razon_social)}</b><small class="mono">N.º ${p.id}${p.nif ? ' · ' + esc(p.nif) : ''}</small></button>`).join('')
        : `<p class="small muted">No está en el padrón${rr.padron?.estado !== 'completo' ? ' (todavía se está armando)' : ''}. Si sabés su número en Shares, ponelo al lado.</p>`;
      $$('#prov-res [data-prov]', el).forEach(b => b.onclick = () => elegir(Number(b.dataset.prov)));
    }, 250); };
  }
  const pn = $('#prov-num', el);
  if (pn) pn.onkeydown = (e) => { if (e.key === 'Enter' && Number(pn.value) > 0) { e.preventDefault(); elegir(Number(pn.value)); } };
  if (pn) pn.onchange = () => { if (Number(pn.value) > 0) elegir(Number(pn.value)); };
  if (form) form.onsubmit = (e) => e.preventDefault();
  const be = $('#b-enviar', el);
  if (be) be.onclick = async () => {
    if (!await confirmar('Se envía a Shares ahora. Antes se controla en vivo que no esté ya cargada.', { boton: 'Enviar a Shares' })) return;
    // 2.30.0: se envía por detrás y se vuelve a la lista; el resultado llega como aviso
    try { if ($('#b-guardar', el)) await guardar(); } catch (e) { return toast(e.message, true); }
    toast(`Enviando la factura #${f.id} a Shares…`); S.cnt = null;
    const volver = '#/x/shares'; location.hash = volver;
    api(`/api/ext/facturas/${f.id}/enviar`, { method: 'POST' })
      .then(res => { toast(`Factura #${f.id}: ${res.mensaje}`, !res.ok); S.cnt = null; contadoresExt(); if (location.hash === volver) router(); })
      .catch(e => toast(`Factura #${f.id}: ${e.message}`, true));
  };
  const leerYa = async (b) => conBoton(b, async () => { const res = await api(`/api/ext/facturas/${f.id}/leer`, { method: 'POST' }); toast(res.mensaje || 'Queda en la fila para leer'); S.cnt = null; recargar(); });
  // Mientras se lee, la pantalla se actualiza sola cada 15 s (solo si sigue abierta en esta factura)
  if (['ext_recibida', 'ext_leyendo'].includes(f.estado)) {
    const hash = location.hash;
    clearTimeout(S.extPoll);
    const mirar = async () => {
      if (location.hash !== hash || document.hidden) { if (location.hash === hash) S.extPoll = setTimeout(mirar, 5000); return; }
      const nr = await api('/api/ext/facturas/' + f.id).catch(() => null);
      if (location.hash !== hash) return;
      if (nr && !['ext_recibida', 'ext_leyendo'].includes(nr.factura.estado)) { toast('Ya se leyó'); S.cnt = null; recargar(); return; }
      if (nr && nr.factura.estado !== f.estado) { recargar(); return; }
      S.extPoll = setTimeout(mirar, 5000);
    };
    S.extPoll = setTimeout(mirar, 5000);
  }
  const brl = $('#b-releer', el);
  if (brl) brl.onclick = async () => { if (await confirmar('Se vuelve a leer el PDF con IA (en los próximos minutos) y se reemplazan los datos que se cargaron a mano.', { boton: 'Volver a leer' })) leerYa(brl); };
  const brc = $('#b-rechazar', el);
  if (brc) brc.onclick = async () => {
    const motivo = await pedirTexto({ titulo: 'Rechazar factura', ayuda: 'No se carga en Shares. Queda registrada con el motivo.', etiqueta: 'Motivo' });
    if (!motivo) return;
    await conBoton(brc, async () => { await api(`/api/ext/facturas/${f.id}/rechazar`, { method: 'POST', body: { motivo } }); toast('Rechazada'); S.cnt = null; recargar(); });
  };
  const bra = $('#b-reabrir', el);
  if (bra) bra.onclick = () => conBoton(bra, async () => { await api(`/api/ext/facturas/${f.id}/reabrir`, { method: 'POST' }); toast('Reabierta'); recargar(); });
}

// ---- 2.29.0: IBAN de proveedores desde un Excel (razón social + IBAN) ----
// Toma la hoja del país de la sociedad elegida (la que tiene una columna "IBAN"). Primero muestra qué va a cambiar.
const sinTildes = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
function hojasIban(wb) {
  const out = [];
  for (const nombre of wb.SheetNames) {
    const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: false, defval: '' });
    const hi = filas.slice(0, 10).findIndex(f => f.some(x => sinTildes(x) === 'IBAN'));
    if (hi < 0) continue;
    const enc = filas[hi].map(sinTildes);
    const ci = enc.indexOf('IBAN');
    let cr = enc.findIndex(h => /RAZON SOCIAL|PROVEEDOR/.test(h));
    if (cr < 0) cr = ci > 0 ? ci - 1 : 0;
    const datos = filas.slice(hi + 1).map(f => ({ razon: String(f[cr] ?? '').trim(), iban: String(f[ci] ?? '').trim() })).filter(f => f.razon);
    out.push({ nombre, titulo: enc[cr] || nombre, datos });
  }
  return out;
}
// Un solo archivo para todos los países: cada hoja con columna "IBAN" se asigna al país que dice su nombre
// (o su primer encabezado): "IBANes ESPAÑA" → sociedades de España, "IBANes ITALIA" → Italia.
const REG_DE_PAIS = { ITALIA: 'ITA', ESPANA: 'ESP', URUGUAY: 'U', 'ESTADOS UNIDOS': 'USA', USA: 'USA', CHILE: 'CL', PARAGUAY: 'PY', MARRUECOS: 'MAR' };
function regionDeHoja(h) {
  const t = `${sinTildes(h.nombre)} ${h.titulo}`;
  const k = Object.keys(REG_DE_PAIS).find(p => new RegExp(`\\b${p}\\b`).test(t));
  return k ? REG_DE_PAIS[k] : null;
}
function modalIbanPlanilla(alTerminar) {
  modal(`<h2>Cargar IBAN desde Excel</h2><p class="muted">Planilla con la razón social y el IBAN de cada proveedor, con una hoja por país (por ejemplo "IBANes ESPAÑA" e "IBANes ITALIA"). Se carga una sola vez: cada hoja se vincula por razón social con los proveedores de Shares de todas las sociedades de ese país. Antes de guardar se muestra el detalle de los cambios.</p>
    <label class="drop"><input type="file" id="f-iban" accept=".xlsx,.xls" hidden>Elegí el archivo Excel</label><div id="iban-paso"></div>`, {
    ancho: true,
    alMontar: (el, cerrar) => {
      let lotes = [];   // [{ pais, nombrePais, filas, r }]
      const cant = (n, uno, varios) => `<b>${n}</b> ${n === 1 ? uno : varios}`;
      const pintar = () => {
        const fila = (x, chk) => `<tr>${chk ? `<td><label class="small"><input type="checkbox" data-rem="${esc(x.clave)}"> Reemplazar</label></td>` : ''}<td><b>${esc(x.razon)}</b>${x.razon !== x.razon_planilla ? `<small class="sub-celda muted">Planilla: ${esc(x.razon_planilla)}</small>` : ''}<small class="sub-celda muted">${esc(x.pais)} · N.º ${x.id}</small></td>${chk ? `<td class="mono small">${esc(x.iban_actual)}</td>` : ''}<td class="mono small">${esc(x.iban)}</td></tr>`;
        const bloque = (l) => { const r = l.r; return `<section style="margin-top:16px"><h3 style="margin:0 0 4px">${esc(l.nombrePais)} <span class="muted small">· hoja “${esc(l.hoja)}” · ${r.sociedades.length === 1 ? '1 sociedad' : r.sociedades.length + ' sociedades'}</span></h3>
          <div class="kpis-mini"><span>${cant(r.nuevos.length, 'IBAN nuevo', 'IBAN nuevos')}</span><span>${cant(r.iguales.length, 'sin cambios', 'sin cambios')}</span><span class="${r.distintos.length ? 'txt-warn' : ''}">${cant(r.distintos.length, 'con otro IBAN', 'con otro IBAN')}</span>
            <span>${cant(r.sin_iban.length, 'sin IBAN en la planilla', 'sin IBAN en la planilla')}</span><span>${cant(r.no_encontrados.length, 'no encontrado en Shares', 'no encontrados en Shares')}</span></div>
          ${r.distintos.length ? `<p class="small muted" style="margin:8px 0 6px">Proveedores que ya tienen otro IBAN: se mantiene el actual salvo que marques reemplazarlo.</p>
            <div class="tabla-wrap" style="max-height:220px"><table><thead><tr><th>Reemplazar</th><th>Proveedor</th><th>IBAN actual</th><th>IBAN de la planilla</th></tr></thead><tbody>${r.distintos.map(x => fila(x, true)).join('')}</tbody></table></div>` : ''}
          ${r.nuevos.length ? `<details style="margin-top:8px"><summary class="small">${cant(r.nuevos.length, 'IBAN nuevo', 'IBAN nuevos')}</summary><div class="tabla-wrap" style="max-height:220px"><table><thead><tr><th>Proveedor</th><th>IBAN</th></tr></thead><tbody>${r.nuevos.map(x => fila(x, false)).join('')}</tbody></table></div></details>` : ''}
          ${r.no_encontrados.length ? `<details style="margin-top:6px"><summary class="small">${cant(r.no_encontrados.length, 'razón social que no está', 'razones sociales que no están')} en el padrón de Shares</summary><p class="small muted">Revisá que el nombre coincida con el de Shares o sumá el proveedor con "Buscar proveedores nuevos".</p><ul class="small">${r.no_encontrados.map(x => `<li>${esc(x.razon)}</li>`).join('')}</ul></details>` : ''}
          ${r.sin_iban.length ? `<details style="margin-top:6px"><summary class="small">${cant(r.sin_iban.length, 'fila sin IBAN válido', 'filas sin IBAN válido')}</summary><ul class="small">${r.sin_iban.map(x => `<li>${esc(x.razon)}: ${esc(x.dato)}</li>`).join('')}</ul></details>` : ''}</section>`; };
        $('#iban-paso', el).innerHTML = lotes.map(bloque).join('') + `<div class="acciones" style="margin-top:16px"><button class="btn btn-negro" id="b-iban-ok">Guardar IBAN</button></div>`;
        $('#b-iban-ok', el).onclick = () => conBoton($('#b-iban-ok', el), async () => {
          const reemplazar = $$('[data-rem]', el).filter(c => c.checked).map(c => c.dataset.rem);
          let ap = 0, pg = 0;
          for (const l of lotes) { const n = await api('/api/ext/proveedores/iban-planilla', { method: 'POST', body: { pais: l.pais, filas: l.filas, aplicar: true, reemplazar } }); ap += n.aplicados || 0; pg += n.pagos_completados || 0; }
          cerrar(); toast(`${ap === 1 ? '1 IBAN guardado' : ap + ' IBAN guardados'}${pg ? ` · ${pg === 1 ? '1 pago pendiente completado' : pg + ' pagos pendientes completados'}` : ''}`);
          alTerminar && alTerminar();
        });
      };
      $('#f-iban', el).onchange = (e) => conBoton(null, async () => {
        if (!window.XLSX) throw new Error('No cargó la librería de Excel. Revisá la conexión.');
        const wb = XLSX.read(await e.target.files[0].arrayBuffer(), { type: 'array' });
        const hojas = hojasIban(wb);
        if (!hojas.length) throw new Error('No se encontró ninguna hoja con una columna "IBAN".');
        lotes = []; const sinSoc = [];
        for (const h of hojas) {
          const reg = regionDeHoja(h) || (hojas.length === 1 ? regionDeSigla(S.soc) : null);
          const soc = (S.socs || []).find(s => regionDeSigla(s.sigla) === reg && s.sigla !== 'ARGENTINA');
          if (!soc) { sinSoc.push(h.nombre); continue; }
          const r = await api('/api/ext/proveedores/iban-planilla', { method: 'POST', body: { pais: soc.sigla, filas: h.datos } });
          lotes.push({ pais: soc.sigla, nombrePais: PAIS_REG[reg] || reg, hoja: h.nombre, filas: h.datos, r });
        }
        if (!lotes.length) throw new Error('Ninguna hoja corresponde a un país de tus sociedades. El nombre de la hoja tiene que decir el país (por ejemplo "IBANes ESPAÑA").');
        pintar();
        if (sinSoc.length) $('#iban-paso', el).insertAdjacentHTML('afterbegin', `<p class="small muted" style="margin:12px 0 0">No se usaron: ${sinSoc.map(esc).join(', ')} (no corresponden a un país de tus sociedades).</p>`);
      });
    },
  });
}

// ---- Proveedores (padrón de la sociedad) ----
async function vistaExtProveedores(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Proveedores</h1><p>${esc(socActual().nombre)}: la lista de proveedores de Shares de esta sociedad. La app la usa para reconocer al proveedor de cada factura.</p></div>
    <div class="acciones">${puede('aprobador') ? `<button class="btn" id="b-iban-xls">${ICO.upload || ''}Cargar IBAN desde Excel</button><button class="btn" id="b-nuevos">${ICO.refresh}Buscar proveedores nuevos</button>` : ''}${puede('admin') ? `<button class="btn btn-ghost" id="b-completo">Rehacer completo</button>` : ''}</div></div>
    <div class="panel panel-pad" id="pad-estado" style="margin-bottom:14px"></div>
    <div class="panel"><div class="filtros"><div class="campo ancho"><label for="q">Buscar</label><input id="q" placeholder="Nombre, identificador fiscal o N.º de Shares"></div>
      ${S.user.rol !== 'consulta' ? `<div class="campo"><label for="num">Agregar por N.º de Shares</label><input id="num" inputmode="numeric" placeholder="Ej. 17"></div>` : ''}</div>
      <div class="tabla-wrap"><table><thead><tr><th>N.º Shares</th><th>Razón social</th><th>Identificador fiscal</th><th>IBAN para pagar</th><th>Cómo se sumó</th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const cargar = async () => {
    const q = $('#q').value.trim();
    const r = await api(`/api/ext/proveedores?pais=${S.soc}&limite=300${q ? '&q=' + encodeURIComponent(q) : ''}`);
    const p = r.padron || {};
    $('#pad-estado').innerHTML = `<p style="margin:0"><b>${p.proveedores || 0}</b> proveedores · <span class="badge ${p.estado === 'completo' ? 'b-ok' : 'b-aviso'}">${esc(PADRON_TXT[p.estado] || p.estado)}</span>
      ${p.estado && p.estado !== 'completo' && p.estado !== 'sin_armar' ? ` <span class="muted small">· va por el N.º ${p.proximo_id}; sigue solo cada 5 minutos</span>` : ''}${p.terminado_at ? ` <span class="muted small">· última vez ${fmtFH(p.terminado_at)}</span>` : ''}</p>
      ${p.error ? `<p class="small txt-warn" style="margin:6px 0 0">Último aviso: ${esc(p.error)}</p>` : ''}`;
    $('#tb').innerHTML = r.proveedores.length ? r.proveedores.map(x => `<tr><td class="mono">${x.id}</td><td><b>${esc(x.razon_social)}</b></td><td class="mono">${esc(x.nif || '—')}</td>
      <td>${(() => { const ori = x.iban && x.iban_at ? `${({ comprobante: 'Del comprobante del último pago', pago: 'Usado en el último pago', manual: 'Cargado a mano', planilla: 'Cargado desde planilla' })[x.iban_origen] || 'Actualizado'}, ${fmtF(x.iban_at)}` : '';
        return `<span class="iban-celda">${x.iban ? `<span class="mono" title="${esc(ori)}">${esc(x.iban)}</span><button type="button" class="iban-ic" data-copiar="${esc(x.iban)}" title="Copiar IBAN" aria-label="Copiar IBAN">${ICO.copy}</button>` : '<span class="muted">—</span>'}${puede('aprobador') ? `<button type="button" class="iban-ic" data-iban="${x.id}" title="${x.iban ? 'Cambiar IBAN' : 'Cargar IBAN'}" aria-label="${x.iban ? 'Cambiar IBAN' : 'Cargar IBAN'}">${ICO.edit}</button>` : ''}</span>`; })()}</td>
      <td class="small muted">${esc({ padron: 'Recorrido del padrón', impagas: 'Por sus facturas impagas', manual: 'Agregado a mano' }[x.origen] || x.origen || '')}</td></tr>`).join('')
      : `<tr><td colspan="5" class="vacio">${q ? 'Sin resultados.' : 'Todavía no hay proveedores: el padrón se está armando.'}</td></tr>`;
    $$('#tb [data-copiar]').forEach(b => b.onclick = () => copiar(b.dataset.copiar));
    $$('#tb [data-iban]').forEach(b => b.onclick = async () => {
      const p = r.proveedores.find(y => String(y.id) === b.dataset.iban);
      const v = await pedirTexto({ titulo: 'IBAN de ' + p.razon_social, ayuda: 'Se usa en las propuestas de pago. Si alguien lo cambia, la próxima propuesta lo marca para revisar.', etiqueta: 'IBAN o cuenta', boton: 'Guardar', minimo: 0, valor: p.iban || '' });
      if (v === null) return;
      await conBoton(b, async () => { await api('/api/ext/proveedores/' + p.id, { method: 'PUT', body: { pais: S.soc, iban: v } }); toast('IBAN guardado'); cargar(); });
    });
  };
  let deb;
  $('#q').oninput = () => { clearTimeout(deb); deb = setTimeout(cargar, 300); };
  const num = $('#num');
  if (num) num.onkeydown = (e) => { if (e.key !== 'Enter' || !(Number(num.value) > 0)) return; conBoton(null, async () => { const r = await api('/api/ext/proveedores/por-numero', { method: 'POST', body: { pais: S.soc, id: Number(num.value) } }); toast('Agregado: ' + r.proveedor.razon_social); num.value = ''; cargar(); }); };
  const padron = (b, modo) => conBoton(b, async () => { await api('/api/ext/padron', { method: 'POST', body: { pais: S.soc, modo } }); toast(modo === 'completo' ? 'Se rehace todo el padrón en segundo plano' : 'Buscando proveedores nuevos en segundo plano'); cargar(); });
  if ($('#b-iban-xls')) $('#b-iban-xls').onclick = () => modalIbanPlanilla(cargar);
  if ($('#b-nuevos')) $('#b-nuevos').onclick = () => padron($('#b-nuevos'), 'nuevos');
  if ($('#b-completo')) $('#b-completo').onclick = async () => { if (await confirmar('Recorre otra vez todos los proveedores de Shares de esta sociedad. Puede demorar unos minutos (continúa en segundo plano).', { boton: 'Rehacer' })) padron($('#b-completo'), 'completo'); };
  await cargar();
}

// ===========================================================================
//  Configuración → Salud e IA — BLOQUE COMÚN (igual en todas las apps; copiar tal cual)
//  saludHtml(bloques, pie): bloques = [{ titulo, filas: [{ ok, t, det, accion, err }] }]
//  iaHtml(g, { extras, porSociedad }): g = respuesta de /salud de gemini-luccianos para esta app
// ===========================================================================
function cfgEstilos() {
  if (document.getElementById('cfg-comun')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="cfg-comun">
  .cfg { --c-line: var(--line, #e5e3de); --c-mut: var(--muted, var(--mute, var(--ink-soft, #6c6a62))); --c-txt: var(--text, var(--ink, #1c1b16));
    --c-ok: var(--pos, #1f7a45); --c-okbg: var(--pos-bg, #e6f2ea); --c-neg: var(--neg, #b42318);
    --c-warn: var(--warn, #a15c07); --c-warnbg: var(--warn-bg, #fdf1dc); --c-s2: var(--surface-2, var(--paper-2, #f0efeb)); --c-s: var(--surface, var(--white, #fff));
    color: var(--c-txt); }
  .cfg-t { font-size: 11.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: var(--c-mut); margin: 22px 0 6px; }
  .cfg-t:first-child { margin-top: 2px; }
  .cfg-f { display: grid; grid-template-columns: 88px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 11px 4px; border-top: 1px solid var(--c-line); }
  .cfg-f:first-of-type { border-top: 0; }
  .cfg-f b { font-weight: 600; }
  .cfg-d { font-size: 12.5px; color: var(--c-mut); margin-top: 1px; }
  .cfg-e { font-size: 12.5px; color: var(--c-neg); margin-top: 3px; }
  .cfg-a { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
  .cfg-b { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; justify-self: start; white-space: nowrap; }
  .cfg-b::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .cfg-b.ok { color: var(--c-ok); background: var(--c-okbg); }
  .cfg-b.no { color: var(--c-warn); background: var(--c-warnbg); }
  .cfg-pie { font-size: 12px; color: var(--c-mut); margin-top: 14px; }
  .cfg-k { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
  .cfg-k > div { border: 1px solid var(--c-line); border-radius: 12px; padding: 12px 14px; background: var(--c-s); }
  .cfg-k small { display: block; font-size: 11px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: var(--c-mut); }
  .cfg-k strong { display: block; font-size: 22px; font-weight: 700; margin: 4px 0 2px; font-variant-numeric: tabular-nums; }
  .cfg-k span { font-size: 12px; color: var(--c-mut); }
  .cfg-tw { overflow-x: auto; border: 1px solid var(--c-line); border-radius: 12px; }
  .cfg-tb { width: 100%; border-collapse: collapse; font-size: 13px; }
  .cfg-tb th { text-align: left; font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; color: var(--c-mut); background: var(--c-s2); padding: 8px 10px; white-space: nowrap; }
  .cfg-tb td { padding: 9px 10px; border-top: 1px solid var(--c-line); vertical-align: top; }
  .cfg-tb .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cfg-tb tr.esta td { background: color-mix(in srgb, var(--c-okbg) 55%, transparent); }
  .cfg-tb tr.tot td { font-weight: 700; }
  .cfg-tb small { display: block; color: var(--c-mut); font-size: 11.5px; }
  .cfg-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
  .cfg-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--line, #e5e3de); margin: 0 0 16px; }
  .cfg-tabs button { border: 0; background: none; padding: 9px 12px; font: inherit; font-weight: 600; font-size: 14px; color: var(--muted, var(--ink-soft, #6c6a62)); cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; }
  .cfg-tabs button.on { color: var(--text, var(--ink, #1c1b16)); border-bottom-color: var(--accent, #4f7a28); }
  .ia-c { border: 1px solid var(--c-line); border-radius: 12px; background: var(--c-s); overflow: hidden; }
  .ia-f { display: grid; grid-template-columns: 46px minmax(0, 1fr) auto 92px 52px; gap: 16px; align-items: center; padding: 16px 18px; border-top: 1px solid var(--c-line); }
  .ia-f:first-child { border-top: 0; }
  .ia-l { width: 46px; height: 46px; border-radius: 12px; border: 1px solid var(--c-line); background: #fff; color: #1c1b16; display: grid; place-items: center; overflow: hidden; transition: opacity .18s; }
  .ia-l > * { grid-area: 1 / 1; } .ia-l b { font-size: 19px; font-weight: 700; } .ia-l b[hidden] { display: none; } .ia-l img { width: 30px; height: 30px; object-fit: contain; }
  .ia-n { min-width: 0; } .ia-n b { display: block; font-size: 17px; font-weight: 700; line-height: 1.3; } .ia-n small { display: block; font-size: 13px; color: var(--c-mut); }
  .ia-u { text-align: right; } .ia-u b { display: block; font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; } .ia-u small { font-size: 12px; color: var(--c-mut); white-space: nowrap; }
  .ia-f.off .ia-l { opacity: .4; } .ia-f.off .ia-n b { color: var(--c-mut); }
  .cfg-b.off { color: var(--c-mut); background: var(--c-s2); }
  .ia-s { position: relative; width: 52px; height: 30px; min-height: 0; padding: 0; border: 0; border-radius: 999px; background: var(--line-strong, #cfccc4); cursor: pointer; transition: background .18s; }
  .ia-s::before { content: ''; position: absolute; width: 24px; height: 24px; left: 3px; top: 3px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, .28); transition: transform .18s; }
  .ia-s[aria-checked="true"] { background: var(--accent, #4f7a28); } .ia-s[aria-checked="true"]::before { transform: translateX(22px); }
  .ia-s:focus-visible { outline: 2px solid var(--accent, #4f7a28); outline-offset: 2px; }
  .ia-m { margin: 10px 2px 0; font-size: 13px; color: var(--c-mut); } .ia-m.mal { color: var(--c-neg); }
  @media (max-width: 640px) { .ia-f { grid-template-columns: 40px minmax(0, 1fr) auto; gap: 10px 12px; padding: 14px; } .ia-l { width: 40px; height: 40px; } .ia-s { grid-column: 3; grid-row: 1; justify-self: end; } .ia-f .cfg-b { grid-column: 2; } .ia-u { grid-column: 3; display: flex; gap: 5px; align-items: baseline; } .ia-u b { font-size: 14px; } }
  @media (max-width: 640px) { .cfg-f { grid-template-columns: 80px minmax(0, 1fr); } .cfg-a { grid-column: 2; justify-content: flex-start; } }
  </style>`);
}
const cfgEsc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Salud: bloques cortos, una línea por conexión o dato. det/err pueden traer HTML armado por la app (ya escapado).
function saludHtml(bloques, pie = '') {
  cfgEstilos();
  return `<div class="cfg">${bloques.filter(b => b && b.filas.some(Boolean)).map(b => `<div class="cfg-t">${cfgEsc(b.titulo)}</div>
    ${b.filas.filter(Boolean).map(f => `<div class="cfg-f"><span class="cfg-b ${f.ok ? 'ok' : 'no'}">${f.ok ? 'OK' : (f.txtNo || 'Falta')}</span>
      <div><b>${cfgEsc(f.t)}</b>${f.det ? `<div class="cfg-d">${f.det}</div>` : ''}${f.err ? `<div class="cfg-e">${f.err}</div>` : ''}</div><div class="cfg-a">${f.accion || ''}</div></div>`).join('')}`).join('')}
    ${pie ? `<div class="cfg-pie">${pie}</div>` : ''}</div>`;
}
const cfgUSD = (v) => 'USD ' + (Number(v) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CFG_MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const cfgMes = (m) => { const [y, mm] = String(m).split('-'); return `${CFG_MES[Number(mm) - 1] || mm} ${String(y).slice(2)}`; };
// ---- Interruptor de Claude y Gemini (bloque común; gemini-luccianos 1.7.0). Uno solo para todas las apps. ----
// iaProvHtml(ps) lo dibuja; iaConectar(el) lo activa y trae el estado al día (otra app pudo haberlo cambiado).
const IA_LOGOS = 'https://herramientas.luccianos.com.ar/img/ia-';   // ia-claude.png e ia-gemini.png; si no están, se ve la inicial
function iaProvHtml(ps, aviso = '') {
  if (!ps || !ps.length) return '<p class="cfg-d">Consultando…</p>';
  const c = ps.find(x => x.id === 'claude'), g = ps.find(x => x.id === 'gemini'), on = (x) => !!x && x.activo;
  const PROB = { sin_credito: 'Sin crédito', clave_invalida: 'Clave inválida', pausa: 'En pausa por fallas' };
  const chip = (x) => {
    if (!x.activo) return ['Apagado', 'off'];
    if (x.problema) return [PROB[x.problema] || 'Con problemas', 'no'];
    if (x.id === 'claude') return [on(g) ? 'Principal' : 'Lee todo', 'ok'];
    return !on(c) ? ['Lee todo', 'ok'] : c.problema ? ['Leyendo ahora', 'ok'] : ['Si falla Claude', 'off'];
  };
  const fila = (x) => { const [t, k] = chip(x); return `<div class="ia-f${x.activo ? '' : ' off'}">
      <span class="ia-l"><b>${cfgEsc(x.nombre[0])}</b><img src="${IA_LOGOS}${cfgEsc(x.id)}.png" alt="" onload="this.previousElementSibling.hidden=true" onerror="this.remove()"></span>
      <span class="ia-n"><b>${cfgEsc(x.nombre)}</b><small>${cfgEsc(x.modelo_nombre || 'El más nuevo disponible')}</small></span>
      <span class="cfg-b ${k}">${t}</span>
      <span class="ia-u"><b>${Number(x.lecturas_hoy || 0).toLocaleString('es-AR')}</b><small>lecturas hoy</small></span>
      <button type="button" class="ia-s" role="switch" data-ia="${cfgEsc(x.id)}" aria-checked="${x.activo ? 'true' : 'false'}" aria-label="Usar ${cfgEsc(x.nombre)}"></button></div>`; };
  const quien = (x) => { if (!x || !x.cambiado_at) return ''; const d = new Date(x.cambiado_at.replace(' ', 'T') + 'Z'); const f = d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long' }); return x.por ? ` A ${x.nombre} lo apagó ${x.por} el ${f}.` : ` ${x.nombre} está apagado desde el ${f}.`; };
  const txt = aviso || (on(c) && on(g) ? 'Lee Claude. Si falla o se queda sin crédito, sigue Gemini.' : on(c) ? 'Lee solo Claude.' + quien(g) : 'Lee solo Gemini. A Claude no se lo llama hasta que se vuelva a prender.' + quien(c));
  return `<div class="ia-c">${ps.map(fila).join('')}</div><p class="ia-m${aviso ? ' mal' : ''}" aria-live="polite" aria-atomic="true">${cfgEsc(txt)}${aviso ? '' : ' El cambio vale para todas las apps.'}</p>`;
}
let iaCola = Promise.resolve(), iaTurno = 0;
function iaConectar(el) {
  const caja = el.querySelector('[data-ia-prov]'); if (!caja) return;
  let ps = null; try { ps = JSON.parse(caja.dataset.iaProv || 'null'); } catch (e) { ps = null; }
  const pintar = (aviso) => { const f = caja.contains(document.activeElement) ? document.activeElement.dataset?.ia : null; caja.innerHTML = iaProvHtml(ps, aviso); if (f) caja.querySelector(`[data-ia="${f}"]`)?.focus(); };
  const t0 = iaTurno;
  api('/api/ia/proveedor').then(r => { if (r.proveedores && t0 === iaTurno && JSON.stringify(r.proveedores) !== JSON.stringify(ps)) { ps = r.proveedores; pintar(); } else if (!ps) { caja.innerHTML = '<p class="cfg-e">No se pudo consultar el estado.</p>'; } })
    .catch(e => { if (!ps) caja.innerHTML = `<p class="cfg-e">${cfgEsc(e.message)}</p>`; });
  caja.onclick = (e) => {
    const b = e.target.closest('[data-ia]'); if (!b || !ps) return;
    const x = ps.find(p => p.id === b.dataset.ia), otro = ps.find(p => p.id !== b.dataset.ia), activo = !x.activo;
    if (!activo && !(otro && otro.activo)) { pintar(otro ? `Tiene que quedar uno prendido. Para apagar ${x.nombre}, primero hay que prender ${otro.nombre}.` : 'Tiene que quedar uno prendido.'); return; }
    // Se ve en el acto y se guarda por detrás; si no se pudo guardar, vuelve a como estaba
    const antes = ps, turno = ++iaTurno;
    ps = ps.map(p => p.id === x.id ? { ...p, activo, problema: null, por: null, cambiado_at: null } : p); pintar();
    iaCola = iaCola.then(() => api('/api/ia/proveedor', { method: 'POST', body: { proveedor: x.id, activo } }))
      .then(r => { if (turno === iaTurno && r.proveedores) { ps = r.proveedores; pintar(); } })
      .catch(err => { if (turno === iaTurno) { ps = antes; pintar('No se guardó el cambio. ' + err.message); } });
  };
}
// Pestaña IA: qué IA se usa y lo que gasta esta app y todas, mes a mes (todo sale de gemini-luccianos)
function iaHtml(g, { extras = [], porSociedad = null } = {}) {
  cfgEstilos();
  if (!g) return '<div class="cfg"><p class="cfg-d">Esta app no está conectada al servicio de lectura con IA.</p></div>';
  if (g.error) return `<div class="cfg"><p class="cfg-e">${cfgEsc(g.error)}</p></div>`;
  const p = g.pago || {};
  const hoy = new Date();
  // Desde noviembre 2026 (cuando arrancó el gasto en IA) hasta este mes; como mucho los últimos 6
  const IA_DESDE = '2026-11';
  const meses = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7)).filter(m => m >= IA_DESDE);
  const apps = new Map();
  for (const h of p.historial || []) {
    const a = apps.get(h.app) || (apps.set(h.app, { nombre: h.app, esta: !!h.es_esta, meses: {} }), apps.get(h.app));
    a.esta = a.esta || !!h.es_esta; a.meses[h.mes] = h;
  }
  const filasApps = [...apps.values()].sort((a, b) => (b.esta - a.esta) || ((b.meses[p.mes]?.usd || 0) - (a.meses[p.mes]?.usd || 0)));
  // Por sociedad: siempre (igual en todas las apps). Si la app no la manda, es toda de Argentina.
  const estaApp = [...apps.values()].find(a => a.esta);
  if (!porSociedad) porSociedad = [{ nombre: 'Argentina', meses: estaApp ? estaApp.meses : {} }];
  const tabla = (titulo, nombreCol, filas) => {
    if (!filas.length) return '';
    const tm = (m) => filas.reduce((s, f) => s + (Number(f.meses[m]?.usd) || 0), 0);
    return `<div class="cfg-t">${cfgEsc(titulo)}</div><div class="cfg-tw"><table class="cfg-tb"><thead><tr><th>${cfgEsc(nombreCol)}</th>${meses.map(m => `<th class="n">${cfgMes(m)}</th>`).join('')}</tr></thead><tbody>
      ${filas.map(f => `<tr class="${f.esta ? 'esta' : ''}"><td><b>${cfgEsc(f.nombre)}</b>${f.esta ? '<small>esta app</small>' : ''}</td>${meses.map(m => `<td class="n">${f.meses[m] ? cfgUSD(f.meses[m].usd) : '<span style="color:var(--c-mut)">—</span>'}</td>`).join('')}</tr>`).join('')}
      ${filas.length > 1 ? `<tr class="tot"><td>Total</td>${meses.map(m => `<td class="n">${filas.some(f => f.meses[m]) ? cfgUSD(tm(m)) : '<span style="color:var(--c-mut)">—</span>'}</td>`).join('')}</tr>` : ''}</tbody></table></div>`;
  };
  return `<div class="cfg">
    <div class="cfg-k">
      <div><small>Esta app este mes</small><strong>${cfgUSD(p.gasto_app_usd)}</strong><span>${cfgEsc(p.app_nombre || '')}</span></div>
      <div><small>Todas las apps</small><strong>${cfgUSD(p.gastado_usd)}</strong><span>${p.proyeccion_usd != null ? 'proyección del mes ' + cfgUSD(p.proyeccion_usd) : 'en el mes'}</span></div>
      <div><small>Tope mensual</small><strong>${p.tope_usd != null ? cfgUSD(p.tope_usd) : '—'}</strong><span>${p.porcentaje != null ? `usado ${p.porcentaje}%` : 'entre todas las apps'}</span></div>
      <div><small>Costo por lectura</small><strong>${p.costo_promedio_usd != null ? cfgUSD(p.costo_promedio_usd) : '—'}</strong><span>promedio del mes</span></div>
    </div>
    <div class="cfg-t">Lectura automática de comprobantes</div>
    <div data-ia-prov="${cfgEsc(JSON.stringify(g.proveedores || null))}">${iaProvHtml(g.proveedores)}</div>
    ${tabla('Esta app, por sociedad', 'Sociedad', porSociedad) || '<div class="cfg-t">Esta app, por sociedad</div><p class="cfg-d">Todavía sin gasto registrado.</p>'}
    ${tabla('Todas las apps, mes a mes', 'App', filasApps)}
    <div class="cfg-pie">${extras.filter(Boolean).map(([k, v]) => `${cfgEsc(k)}: <b>${cfgEsc(v)}</b>`).join(' · ')}${extras.length ? '<br>' : ''}En dólares, como cobra el servicio. El tope es compartido entre todas las apps.</div>
  </div>`;
}

// ===========================================================================
//  TESORERÍA (2.19.0): Clari ve solo los pagos que aprobó el Director (sociedades de afuera),
//  los paga por transferencia y los marca como pagados. Al marcar, le llega un mail a quien armó la propuesta.
// ===========================================================================
const esTesoreria = () => S.user?.rol === 'tesoreria';
const RUTAS_TESO = [
  { re: /^#\/tesoreria$/, v: vistaTesoreria, nav: 'tesoreria', miga: '<b>Pagos</b>' },
  { re: /^#\/guia$/, v: guiaTesoreria, nav: 'guia', miga: '<b>Guía de uso</b>' },
  { re: /^#\/cuenta$/, v: vistaMiCuenta, nav: '', miga: '<b>Mi cuenta</b>' },
];
function shellTeso(ruta) {
  const a = ruta.nav;
  const it = (k, ic, t, cnt = '') => `<a href="#/${k}" class="${k === a ? 'activo' : ''}" ${k === a ? 'aria-current="page"' : ''}>${ICO[ic]}<span>${t}</span>${cnt}</a>`;
  return `<div class="app">
    <aside class="side">
      <a class="brand" href="#/tesoreria"><img src="logo-negro.png" alt="Lucciano's"><span>Facturas de proveedores</span></a>
      <nav class="nav" aria-label="Secciones">
        ${it('tesoreria', 'coin', 'Pagos', '<span class="cnt hot" data-cnt="teso"></span>')}
        <div class="grp-t">Ayuda</div>
        ${it('guia', 'book', 'Guía de uso')}
      </nav>
      <div class="me"><a class="av" href="#/cuenta" title="Mi cuenta">${esc(iniciales(S.user.nombre))}</a>
        <a class="who" href="#/cuenta"><b>${esc(S.user.nombre)}</b><small>Tesorería</small></a>
        <div class="ibtns"><button class="ibtn" id="b-tema" title="Claro / oscuro" aria-label="Cambiar tema">${temaActual() === 'dark' ? ICO.sun : ICO.moon}</button><a class="ibtn" href="${PORTAL}" title="Volver al portal" aria-label="Volver al portal">${svgI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>')}</a></div></div>
    </aside>
    <div style="min-width:0">
      <header class="top"><img class="marca-m" src="logo-negro.png" alt="Lucciano's"><div class="crumbs">${ruta.miga}</div><span style="flex:1"></span>
        <button class="ibtn" id="b-actualizar" title="Actualizar" aria-label="Actualizar">${ICO.refresh}</button></header>
      <main id="vista" class="entra"><div class="vacio"><span class="cargando"></span></div></main>
    </div></div>
    <nav class="mnav" aria-label="Secciones">
      <a href="#/tesoreria" class="${a === 'tesoreria' ? 'activo' : ''}">${ICO.coin}Pagos<span class="cnt hot" data-cnt="teso"></span></a>
      <a href="#/guia" class="${a === 'guia' ? 'activo' : ''}">${ICO.book}Ayuda</a>
      <a href="#/cuenta" class="${a === '' ? 'activo' : ''}">${ICO.users}Cuenta</a>
    </nav>`;
}
async function routerTeso(h) {
  const r = RUTAS_TESO.find(x => x.re.test(h));
  if (!r) { location.replace('#/tesoreria'); return routerTeso('#/tesoreria'); }
  $('#app').innerHTML = shellTeso(r);
  $('#b-actualizar').onclick = actualizar;
  $('#b-tema').onclick = alternarTema;
  S.vista = h; window.scrollTo(0, 0);
  try { await r.v($('#vista')); }
  catch (e) { if ($('#vista')) { $('#vista').innerHTML = `<div class="panel panel-pad"><h2>No se pudo cargar</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-acento" id="b-reint">${ICO.refresh}Reintentar</button></div>`; $('#b-reint').onclick = router; } }
}
// Fecha de hoy en Argentina (AAAA-MM-DD)
const hoyTeso = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const SIMB_TESO = { EUR: '€', USD: 'USD', UYU: '$\u00a0UY', PES: '$', CLP: 'CLP$', PYG: '₲', MAD: 'MAD' };
const plataTeso = (mon, v) => `${SIMB_TESO[mon] || mon} ${fmtNum.format(Number(v) || 0)}`;
// 2.31.0: lo del mismo proveedor, a la misma cuenta y en la misma moneda va junto: un importe, un IBAN y, abajo, el detalle de cada factura
function gruposTeso(l) {
  const m = new Map();
  for (const i of l.items) {
    const mon = i.moneda_pago || l.moneda;
    const k = [String(i.id_fiscal || i.proveedor || i.id).toUpperCase().replace(/\s+/g, ''), String(i.iban || '').replace(/\s+/g, '').toUpperCase(), mon].join('|');
    const g = m.get(k) || { items: [], mon, total: 0 };
    g.items.push(i); g.total = Math.round((g.total + Number(i.importe_pago ?? i.importe ?? 0)) * 100) / 100; m.set(k, g);
  }
  return [...m.values()];
}
const celdaIbanTeso = (i) => (i.avisos?.length ? `<div>${i.avisos.map(a => `<span class="badge b-critica">${esc(a)}</span>`).join(' ')}</div>` : '') + celdaIban0(i);
const celdaIban0 = (i) => i.iban ? `<span class="mono">${esc(i.iban)}</span> <button class="btn-link" data-copiar="${esc(i.iban)}">copiar</button>` : '<span class="txt-warn small">sin IBAN: solicitarlo a quien armó la propuesta</span>';
const filaTeso = (i, l, ver) => `<tr>${ver ? '' : `<td><input type="checkbox" data-item="${i.id}" data-lote-de="${l.id}" aria-label="Elegir"></td>`}
          <td><b>${esc(i.proveedor || '—')}</b>${i.id_fiscal ? `<small class="sub-celda mono">${esc(i.id_fiscal)}</small>` : ''}</td>
          <td class="small">${esc(i.concepto || '')}${i.fecha_vto ? `<small class="sub-celda">vence ${fmtF(i.fecha_vto)}</small>` : ''}</td>
          <td>${celdaIbanTeso(i)}</td>
          <td class="num"><b>${plataTeso(i.moneda_pago || l.moneda, i.importe_pago ?? i.importe)}</b>${i.moneda_pago && i.moneda_pago !== l.moneda ? `<small class="sub-celda">en Shares ${plataTeso(l.moneda, i.importe)}</small>` : ''}</td>
          <td style="text-align:right;white-space:nowrap">${i.factura_id ? `<button class="btn btn-chico btn-ghost" data-pdf="${i.factura_id}">Ver factura</button>` : i.proforma_archivo ? `<button class="btn btn-chico btn-ghost" data-prof="${i.id}">Ver proforma</button>` : ''}</td></tr>`;
async function vistaTesoreria(el) {
  // 2.27.1: administradores: por la sociedad elegida arriba. Argentina no pasa por Tesorería (se registra en la propuesta)
  const admin = S.user.rol !== 'tesoreria';
  if (admin && !esExt()) {
    el.innerHTML = `<div class="encabezado"><div><h1>Pagos de Tesorería</h1></div></div><div class="panel"><div class="vacio"><span class="grande">Esto es para las sociedades de afuera</span>En Argentina los pagos se registran en cada propuesta. Elegí arriba una sociedad de otro país para ver lo que Tesorería tiene que pagar y lo que ya pagó.</div></div>`;
    return;
  }
  const r = await api('/api/tesoreria' + (admin ? '?soc=' + encodeURIComponent(S.soc) : ''));
  const nPend = r.lotes.reduce((a, l) => a + l.items.length, 0), nSinComp = r.pagados.filter(p => !p.comprobante_nombre).length;
  pintarContadores({ teso: nPend });
  // 2.25.0: totales por la moneda en que se paga (Uruguay: pesos uruguayos y dólares). solo_ver: admin (Ximena) mira sin marcar
  const totMon = {}, nMon = {};
  for (const l of r.lotes) for (const [m, v] of Object.entries(l.totales || { [l.moneda]: l.total })) totMon[m] = (totMon[m] || 0) + v;
  for (const l of r.lotes) for (const i of l.items) { const m = i.moneda_pago || l.moneda; nMon[m] = (nMon[m] || 0) + 1; }
  const ver = !!r.solo_ver;
  const totLote = (l) => Object.entries(l.totales || { [l.moneda]: l.total }).map(([m, v]) => plataTeso(m, v)).join(' + ');
  el.innerHTML = `
    <div class="encabezado"><div><h1>${ver ? 'Pagos de Tesorería' : 'Pagos'}</h1><p>${ver ? 'Lo que aprobó el Director y Tesorería tiene que pagar, por sociedad y fecha de pago, y lo que ya se pagó. Es solo para ver: los pagos los marca Tesorería.' : 'Lo que aprobó el Director, por sociedad y fecha de pago. Pagalos por transferencia y marcalos como pagados: a quien armó la propuesta le llega un aviso. Más abajo están los ya pagados, a los que también se les puede subir el comprobante.'}</p></div>
      <div class="acciones">${nPend ? `<button class="btn" id="b-excel">${ICO.doc}Bajar Excel</button>` : ''}${!ver && (nPend || nSinComp) ? `<button class="btn btn-acento" id="b-comps">${ICO.upload}Subir comprobantes</button>` : ''}</div></div>
    ${ver ? '' : '<input type="file" id="cp-f" accept="application/pdf" multiple hidden><div id="cola-comp"></div>'}
    ${!r.sociedades.length ? `<div class="panel panel-pad"><p class="muted">Todavía no tenés sociedades asignadas para pagar. Solicitá el acceso a contabilidad.</p></div>` : ''}
    ${nPend ? `<div class="kpis" style="margin-bottom:16px">${Object.entries(totMon).map(([mon, t]) => `<div class="kpi"><div class="et">Para pagar en ${esc(mon)}</div><div class="val">${plataTeso(mon, t)}</div><div class="sub">${plu(nMon[mon] || 0, 'pago', 'pagos')}</div></div>`).join('')}</div>` : ''}
    ${r.lotes.length ? r.lotes.map(l => `<section class="panel" style="margin-bottom:16px" data-lote="${l.id}">
      <div class="panel-titulo"><h2>${esc(l.sociedad)} · pago del ${fmtF(l.fecha_pago)}</h2><span class="badge b-lista">${totLote(l)}</span></div>
      <div class="tabla-wrap"><table><thead><tr>${ver ? '' : `<th style="width:34px"><input type="checkbox" data-todos="${l.id}" aria-label="Elegir todos"></th>`}<th>Proveedor</th><th>Concepto</th><th>IBAN / cuenta</th><th class="num">Importe</th><th></th></tr></thead><tbody>
        ${gruposTeso(l).map(g => g.items.length === 1 ? filaTeso(g.items[0], l, ver) : `<tr class="teso-grupo">${ver ? '' : `<td><input type="checkbox" data-item="${g.items.map(i => i.id).join(',')}" data-lote-de="${l.id}" aria-label="Elegir"></td>`}
          <td><b>${esc(g.items[0].proveedor || '—')}</b>${g.items[0].id_fiscal ? `<small class="sub-celda mono">${esc(g.items[0].id_fiscal)}</small>` : ''}</td>
          <td class="small">${g.items.length} ${g.items.some(i => i.proforma) ? 'pagos' : 'facturas'} · una sola transferencia</td>
          <td>${celdaIbanTeso(g.items[0])}</td>
          <td class="num"><b>${plataTeso(g.mon, g.total)}</b></td><td></td></tr>
          ${g.items.map(i => `<tr class="teso-det">${ver ? '' : '<td></td>'}<td></td>
            <td class="small">${esc(i.concepto || '')}${i.fecha_vto ? ` · vence ${fmtF(i.fecha_vto)}` : ''}</td><td></td>
            <td class="num small">${plataTeso(i.moneda_pago || l.moneda, i.importe_pago ?? i.importe)}</td>
            <td style="text-align:right;white-space:nowrap">${i.factura_id ? `<button class="btn btn-chico btn-ghost" data-pdf="${i.factura_id}">Ver factura</button>` : i.proforma_archivo ? `<button class="btn btn-chico btn-ghost" data-prof="${i.id}">Ver proforma</button>` : ''}</td></tr>`).join('')}`).join('')}
      </tbody></table></div>
      ${ver ? '' : `<div class="panel-pad acciones" style="justify-content:flex-end"><span class="muted small" data-sel="${l.id}">Elegí los pagos que ya hiciste</span><button class="btn btn-acento" data-pagar="${l.id}" disabled>${ICO.check}Marcar como pagados</button></div>`}
    </section>`).join('') : `<div class="panel"><div class="vacio"><span class="grande">Nada para pagar</span>Cuando el Director apruebe una propuesta, aparece acá y te llega un mail.</div></div>`}
    <div class="panel"><div class="panel-titulo"><h2>Pagados en los últimos 45 días</h2>${nSinComp ? `<span class="muted small">${ver ? `${nSinComp} sin comprobante` : `${nSinComp} sin comprobante: se cargan con “Subir comprobantes”`}</span>` : ''}</div>
      ${r.pagados.length ? `<div class="tabla-wrap"><table><thead><tr><th>Fecha</th><th>Sociedad</th><th>Proveedor</th><th>Referencia</th><th class="num">Importe</th><th></th></tr></thead><tbody>
        ${r.pagados.map(p => `<tr><td class="mono">${fmtF(p.pagado_at)}</td><td>${esc(p.sociedad)}</td><td>${esc(p.proveedor || '—')}<small class="sub-celda">${esc(p.concepto || '')}</small></td><td class="small">${esc(p.pago_ref || '—')}</td><td class="num">${plataTeso(p.moneda_pago || p.moneda_soc, p.importe_pago ?? p.importe)}</td><td style="text-align:right;white-space:nowrap">${p.comprobante_nombre ? `<button class="btn-link small link-comp" data-comp="${p.id}" title="${esc(p.comprobante_nombre)}">${ICO.doc}Comprobante</button>` : '<span class="muted small">Sin comprobante</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="vacio">Todavía no hay pagos marcados.</div>'}</div>`;
  $$('[data-copiar]', el).forEach(b => b.onclick = () => copiar(b.dataset.copiar));
  $$('[data-pdf]', el).forEach(b => b.onclick = () => abrirPdfFactura(Number(b.dataset.pdf)));
  $$('[data-comp]', el).forEach(b => b.onclick = () => bajarComprobante(b.dataset.comp));
  $$('[data-prof]', el).forEach(b => b.onclick = () => bajarComprobante(b.dataset.prof, 'proforma'));
  if (!ver) colaComprobantesUI(el, r);
  const actualizarSel = (lid) => {
    const sel = $$(`[data-lote-de="${lid}"]:checked`, el);
    const l = r.lotes.find(x => String(x.id) === String(lid));
    const tot = {};
    const idsSel = sel.flatMap(c => c.dataset.item.split(','));
    for (const id of idsSel) { const i = l.items.find(x => String(x.id) === id); if (!i) continue; const m = i.moneda_pago || l.moneda; tot[m] = (tot[m] || 0) + Number(i.importe_pago ?? i.importe ?? 0); }
    $(`[data-sel="${lid}"]`, el).textContent = sel.length ? `${plu(sel.length, 'transferencia elegida', 'transferencias elegidas')} · ${Object.entries(tot).map(([m, v]) => plataTeso(m, v)).join(' + ')}` : 'Elegí los pagos que ya hiciste';
    $(`[data-pagar="${lid}"]`, el).disabled = !sel.length;
  };
  $$('[data-item]', el).forEach(c => c.onchange = () => actualizarSel(c.dataset.loteDe));
  $$('[data-todos]', el).forEach(c => c.onchange = () => { $$(`[data-lote-de="${c.dataset.todos}"]`, el).forEach(x => { x.checked = c.checked; }); actualizarSel(c.dataset.todos); });
  $$('[data-pagar]', el).forEach(b => b.onclick = () => {
    const lid = b.dataset.pagar, ids = $$(`[data-lote-de="${lid}"]:checked`, el).flatMap(x => x.dataset.item.split(',').map(Number));
    const l = r.lotes.find(x => String(x.id) === String(lid));
    modal(`<h2>Marcar ${ids.length === 1 ? 'el pago' : ids.length + ' pagos'} como realizados</h2><p class="muted">${esc(l.sociedad)}. Quien armó la propuesta recibe un aviso por correo.</p>
      <div class="fila"><div class="campo"><label for="tp-f">Fecha del pago</label><input type="date" id="tp-f" value="${hoyTeso()}"></div>
      <div class="campo ancho"><label for="tp-r">Referencia (opcional)</label><input id="tp-r" maxlength="120" placeholder="Ej. número de transferencia"></div></div>
      <div class="acciones" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-cerrar>Cancelar</button><button class="btn btn-acento" id="tp-ok">${ICO.check}Marcar como pagados</button></div>`, {
      alMontar: (m, cerrarModal) => { $('#tp-ok', m).onclick = () => conBoton($('#tp-ok', m), async () => {
        const res = await api('/api/tesoreria/pagar', { method: 'POST', body: { items: ids, fecha: $('#tp-f', m).value, referencia: $('#tp-r', m).value, app_url: location.href } });
        cerrarModal(); toast(res.aviso || `${res.marcados === 1 ? '1 pago marcado como' : res.marcados + ' pagos marcados como'} realizados`, !!res.aviso); vistaTesoreria(el);
      }); $$('[data-cerrar]', m).forEach(b => b.onclick = cerrarModal); },
    });
  });
  if ($('#b-excel', el)) $('#b-excel', el).onclick = () => descargarCsv(`pagos_a_realizar_${hoyTeso()}.csv`, [
    ['Sociedad', 'Fecha de pago', 'Proveedor', 'Identificador fiscal', 'Concepto', 'IBAN / cuenta', 'Moneda', 'Importe', 'Propuesta'],
    ...r.lotes.flatMap(l => gruposTeso(l).map(g => { const i = g.items[0]; return [l.sociedad, l.fecha_pago, i.proveedor || '', i.id_fiscal || '', g.items.map(x => x.concepto || '').filter(Boolean).join(' / '), i.iban || '', g.mon, String(g.total).replace('.', ','), '#' + l.id]; })),
  ]);
}
async function guiaTesoreria(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Guía de uso</h1><p>Cómo funcionan los pagos de las sociedades de afuera.</p></div></div>
    <div class="panel panel-pad guia-txt" style="max-width:760px">
      <p><b>1. Te llega un mail</b> cuando el Director aprueba una propuesta de pagos (Europa, Uruguay o Estados Unidos). También aparece en “Para hoy” del portal.</p>
      <p><b>2. En “Pagos”</b> está todo lo aprobado, por sociedad y fecha de pago, con el IBAN de cada proveedor (botón “copiar”) y la factura si la necesitás. Si hay varias facturas del mismo proveedor, aparecen juntas: un solo importe y un solo IBAN para una sola transferencia, con el detalle de cada factura debajo.</p>
      <p><b>3. Hacé las transferencias</b> desde el banco de cada sociedad. Con “Bajar Excel” tenés la lista completa.</p>
      <p><b>4. Tocá “Subir comprobantes” y arrastrá todos los PDF del banco juntos.</b> La app los lee, encuentra a qué pago corresponde cada uno (por IBAN e importe, o proveedor e importe; si una transferencia paga varias facturas del mismo proveedor, también) y les pone el nombre <i>fecha - proveedor - sociedad</i>. Revisá lo marcado “Revisalo” y tocá “Marcar como pagados”: quedan pagados con la fecha de cada transferencia y a quien armó la propuesta le llega un único correo con el detalle.</p>
      <p><b>Sin comprobante:</b> también podés tildar los pagos y tocar “Marcar como pagados”, como antes. El comprobante se puede cargar después: tocá “Subir comprobantes” y la app lo encuentra entre los pagos ya realizados de los últimos 45 días. La fecha del pago no cambia.</p>
      <p><b>Si falta un IBAN</b>, pedíselo a quien armó la propuesta: lo carga en la app y la próxima vez ya aparece.</p>
      <p><b>El IBAN se va guardando solo:</b> cada vez que marcás un pago, el IBAN con el que se pagó (el del comprobante, si lo subiste) queda en la ficha del proveedor para la próxima propuesta.</p>
      <p class="muted">Consultas: contabilidad@luccianos.com.ar</p></div>`;
}

// ===========================================================================
//  TESORERÍA · comprobantes (2.20.0): se suben todos juntos, la IA los lee y los empareja con los pagos;
//  Clari confirma con un botón. Cada comprobante queda en Drive como "fecha - proveedor - sociedad.pdf".
// ===========================================================================
async function bajarComprobante(itemId, cual = 'comprobante') {
  try {
    const res = await api(`/api/pagos/items/${itemId}/${cual === 'proforma' ? 'proforma' : 'comprobante'}`, { raw: true });
    const nombre = decodeURIComponent((res.headers.get('Content-Disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] || cual + '.pdf');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { toast(e.message, true); }
}
// 2.26.0: comprobantes en cola. Se suben todos juntos y la pantalla queda libre: la lectura y el guardado van por atrás
// (en el servidor), así que se puede seguir trabajando o cerrar la app. Acá se ve cómo va cada uno y se confirma de una.
function colaComprobantesUI(el, r) {
  const pend = r.lotes.flatMap(l => l.items.map(i => ({ ...i, lote_id: l.id, sociedad: l.sociedad, mon: i.moneda_pago || l.moneda, importe: i.importe_pago ?? i.importe })));
  // Los que ya figuran pagados y todavía no tienen comprobante: se les agrega sin cambiar la fecha del pago
  const pagos = r.pagados.filter(p => !p.comprobante_nombre).map(p => ({ ...p, mon: p.moneda_pago || p.moneda_soc, importe: p.importe_pago ?? p.importe }));
  const items = [...pend, ...pagos], idsPagos = new Map(pagos.map(p => [p.id, p]));
  const yaPago = (c) => !!c.items?.length && c.items.every(id => idsPagos.has(id));
  const etiqueta = (i) => `${i.proveedor || '—'} · ${i.sociedad} · ${plataTeso(i.mon, i.importe)}`;
  const caja = $('#cola-comp', el), inp = $('#cp-f', el);
  let cola = [], subiendo = [], guardadosAntes = null;
  clearTimeout(S.colaCompTimer);
  const seguir = () => location.hash.startsWith('#/tesoreria') && document.body.contains(caja);
  const cargar = async () => {
    if (!seguir()) return;
    try { cola = (await api('/api/tesoreria/cola')).cola || []; } catch (e) { /* se reintenta */ }
    const guardados = cola.filter(c => c.estado === 'guardado').length;
    // Se guardó algo nuevo: los pagos pasan a "pagados" → se recarga la pantalla
    if (guardadosAntes !== null && guardados > guardadosAntes) { vistaTesoreria(el); return; }
    guardadosAntes = guardados;
    pintar();
    if (cola.some(c => c.estado === 'leyendo' || c.estado === 'guardando') || subiendo.length) S.colaCompTimer = setTimeout(cargar, 4000);
  };
  const pintar = () => {
    if (!seguir()) return;
    const vivos = cola.filter(c => c.estado !== 'guardado' && c.estado !== 'descartado');
    const nGuard = cola.filter(c => c.estado === 'guardado').length;
    if (!vivos.length && !subiendo.length) { caja.innerHTML = nGuard ? `<p class="small muted" style="margin:0 0 14px">${ICO.check} ${plu(nGuard, 'comprobante guardado', 'comprobantes guardados')} en las últimas horas, con su pago marcado.</p>` : ''; return; }
    const usados = new Map();
    vivos.forEach(c => (c.items || []).forEach(id => usados.set(id, [...(usados.get(id) || []), c.id])));
    const listos = vivos.filter(c => c.estado === 'listo' && c.items?.length && c.items.every(id => usados.get(id).length === 1));
    const leyendo = vivos.filter(c => c.estado === 'leyendo').length + subiendo.length, guardando = vivos.filter(c => c.estado === 'guardando').length;
    const conf = { alta: ['b-ok', 'Seguro'], media: ['b-normal', 'Revisalo'], baja: ['b-normal', 'Revisalo'] };
    caja.innerHTML = `<section class="panel" style="margin-bottom:18px"><div class="panel-titulo"><h2>Comprobantes en cola</h2>
        <span class="muted small">${leyendo ? `<span class="cargando"></span> leyendo ${leyendo}… ` : ''}${guardando ? `<span class="cargando"></span> guardando ${guardando}… ` : ''}${nGuard ? `· ${plu(nGuard, 'guardado', 'guardados')}` : ''}</span></div>
      <div class="panel-pad"><p class="small muted" style="margin:0 0 10px">Se leen y se guardan automáticamente, aunque cierres la app. Revisá el pago de cada uno (los que dicen <b>Seguro</b> ya están bien) y guardalos todos juntos. Si el pago ya figura pagado, solo se le agrega el comprobante.</p>
      <div class="tabla-wrap"><table><thead><tr><th>Comprobante</th><th>Leído</th><th>Pago</th><th>Fecha</th><th></th></tr></thead><tbody>
      ${subiendo.map(n => `<tr><td class="small"><b>${esc(n)}</b></td><td class="small"><span class="cargando"></span> subiendo…</td><td></td><td></td><td></td></tr>`).join('')}
      ${vivos.map(c => {
        const rep = (c.items || []).some(id => usados.get(id).length > 1);
        const k = conf[c.confianza];
        const grupo = c.items?.length > 1 ? `<div class="small"><b>${c.items.length} facturas:</b> ${esc(c.items.map(id => items.find(i => i.id === id)?.concepto || '').join(', '))}</div>` : '';
        const quieto = c.estado === 'leyendo' || c.estado === 'guardando';
        return `<tr><td class="small"><b>${esc(c.archivo)}</b>${c.error ? `<div class="txt-neg">${esc(c.error)}</div>` : ''}</td>
          <td class="small">${c.estado === 'leyendo' ? '<span class="cargando"></span> leyendo…' : c.estado === 'guardando' ? '<span class="cargando"></span> guardando…' : c.leido ? `${esc(c.leido.beneficiario || '—')}<br><span class="muted">${c.leido.importe != null ? esc(plataTeso(c.leido.moneda || '', c.leido.importe)) : ''}</span>` : '—'}</td>
          <td>${quieto ? '' : `<select data-cc-it="${c.id}" style="max-width:320px"><option value="">— Elegí el pago —</option>
            ${c.items?.length > 1 ? `<option value="grupo" selected>${c.items.length} facturas de ${esc(items.find(i => i.id === c.items[0])?.proveedor || '')}</option>` : ''}
            ${[['Pendientes', pend], ['Ya pagados, sin comprobante', pagos]].map(([t, l]) => l.length ? `<optgroup label="${t}">${l.map(i => `<option value="${i.id}" ${c.items?.length === 1 && c.items[0] === i.id ? 'selected' : ''}>${esc(etiqueta(i))}${i.pagado_at ? ` · ${fmtF(i.pagado_at)}` : ''}</option>`).join('')}</optgroup>` : '').join('')}</select>
            ${grupo}${k ? ` <span class="badge ${k[0]}" title="${esc(c.motivo || '')}">${k[1]}</span>` : ''}${rep ? '<div class="small txt-neg">Ese pago ya está en otro comprobante</div>' : ''}`}</td>
          <td>${quieto ? '' : yaPago(c) ? `<span class="small">Pagado el ${fmtF(idsPagos.get(c.items[0]).pagado_at)}</span>` : `<input type="date" data-cc-f="${c.id}" value="${esc(c.fecha || hoyTeso())}">`}</td>
          <td>${quieto ? '' : `<button class="btn-icono" data-cc-x="${c.id}" title="Sacar de la cola" aria-label="Sacar de la cola">×</button>`}</td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="acciones" style="justify-content:flex-end;margin-top:12px"><span class="muted small">${listos.length ? `${plu(listos.length, 'comprobante', 'comprobantes')} → ${plu(listos.reduce((a, c) => a + c.items.length, 0), 'pago', 'pagos')}` : ''}</span>
        <button class="btn btn-acento" id="cc-ok" ${listos.length ? '' : 'disabled'}>${ICO.check}${listos.length && listos.every(yaPago) ? 'Guardar comprobantes' : 'Marcar como pagados'}${listos.length ? ` (${listos.length})` : ''}</button></div></div></section>`;
    const editar = (id, body) => api('/api/tesoreria/cola/' + id, { method: 'PUT', body }).then(cargar).catch(e => toast(e.message, true));
    $$('[data-cc-it]', caja).forEach(sel => sel.onchange = () => { if (sel.value === 'grupo') return; const c = cola.find(x => String(x.id) === sel.dataset.ccIt); c.items = sel.value ? [Number(sel.value)] : []; c.confianza = null; c.error = null; pintar(); editar(c.id, { items: c.items }); });
    $$('[data-cc-f]', caja).forEach(i => i.onchange = () => { const c = cola.find(x => String(x.id) === i.dataset.ccF); c.fecha = i.value; editar(c.id, { fecha: i.value }); });
    $$('[data-cc-x]', caja).forEach(b => b.onclick = () => { cola = cola.filter(x => String(x.id) !== b.dataset.ccX); pintar(); editar(b.dataset.ccX, { descartar: true }); });
    const ok = $('#cc-ok', caja);
    if (ok) ok.onclick = () => conBoton(ok, async () => {
      const ids = listos.map(c => c.id), solo = listos.every(yaPago);
      await api('/api/tesoreria/cola/confirmar', { method: 'POST', body: { ids, app_url: location.href } });
      cola.forEach(c => { if (ids.includes(c.id)) c.estado = 'guardando'; });
      toast(`Guardando ${plu(ids.length, 'comprobante', 'comprobantes')} por atrás. Podés seguir: ${solo ? 'cuando terminen, quedan en cada pago y le avisamos' : 'cuando terminen, los pagos pasan a pagados y le avisamos'} a quien armó cada propuesta.`);
      pintar(); clearTimeout(S.colaCompTimer); S.colaCompTimer = setTimeout(cargar, 3000);
    });
  };
  // Subida: 3 a la vez; cada una tarda lo que tarda en mandarse el PDF (la lectura sigue en el servidor)
  const subir = async (files) => {
    const lista = [...files];
    const pdfs = lista.filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (pdfs.length < lista.length) toast('Solo se aceptan PDF', true);
    if (!pdfs.length) return;
    subiendo.push(...pdfs.map(f => f.name)); pintar();
    const pend = [...pdfs]; let errores = 0;
    const trabajar = async () => {
      for (let f = pend.shift(); f; f = pend.shift()) {
        try {
          const b64 = await new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = err; fr.readAsDataURL(f); });
          await api('/api/tesoreria/cola', { method: 'POST', body: { pdf_base64: b64, archivo_nombre: f.name } });
        } catch (e) { errores++; toast(e.message, true); }
        subiendo.splice(subiendo.indexOf(f.name), 1);
        clearTimeout(S.colaCompTimer); await cargar();
      }
    };
    await Promise.all([trabajar(), trabajar(), trabajar()]);
    if (!errores) toast(`${plu(pdfs.length, 'comprobante', 'comprobantes')} en la cola: se están leyendo.`);
  };
  if ($('#b-comps', el)) $('#b-comps', el).onclick = () => inp.click();
  inp.onchange = () => { subir(inp.files); inp.value = ''; };
  el.ondragover = (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); el.classList.add('sobre-teso'); } };
  el.ondragleave = (e) => { if (e.target === el) el.classList.remove('sobre-teso'); };
  el.ondrop = (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); el.classList.remove('sobre-teso'); subir(e.dataTransfer.files); };
  cargar();
}

// ---- Configuración → Para revisar (2.20.0): por qué caen facturas a revisar, con datos reales ----
const MOTIVO_TXT = {
  PROVEEDOR_NUEVO: 'Primera factura del proveedor (todavía no aprendió)', FORMATO_CAMBIO: 'El proveedor cambió el formato de su factura',
  LECTURA: 'No se pudo leer algún dato', QR_INCONSISTENTE: 'El QR no coincide con lo impreso', ARITMETICA: 'Los importes no cierran',
  NO_CUADRA: 'No cuadra con el total', IMPUTACION: 'Falta o duda la cuenta contable', CUENTA: 'Cuenta contable', CUENTA_INEXISTENTE: 'La cuenta no existe en Shares',
  PROVEEDOR: 'Proveedor sin identificar', PROVEEDOR_DESCONOCIDO: 'Proveedor que no está en Shares', PROVEEDOR_NO_EN_SHARES: 'Proveedor que no está en Shares',
  PROVEEDOR_POR_NOMBRE: 'Proveedor reconocido solo por el nombre', PROVEEDOR_COND_IVA: 'Condición de IVA del proveedor', CBU: 'CBU', CBU_NUEVO: 'CBU nuevo o distinto',
  DESTINATARIO: 'No está dirigida a la empresa', DUPLICADO: 'Posible duplicada', DUPLICADA: 'Duplicada', YA_EN_SHARES: 'Ya está en Shares',
  ARCA_RECHAZADO: 'ARCA la rechazó', ARCA_PENDIENTE: 'ARCA todavía no la constató', ARCA_ERROR: 'ARCA no respondió', ARCA_OBS: 'ARCA con observaciones',
  FECHA: 'Fecha fuera de lo esperado', FECHA_FUTURA: 'Fecha futura', FECHA_DUDOSA: 'Fecha dudosa', FECHA_CORREGIDA: 'Fecha corregida', MONEDA: 'Moneda extranjera', FACTURA_B: 'Factura B o C', TIPO_NO_SOPORTADO: 'Tipo de comprobante no contemplado',
  FALTAN_DATOS: 'Faltan datos', IA_OBS: 'Observación de la IA', NO_ES_FACTURA: 'Puede no ser una factura', RETENCION_PENDIENTE: 'Retención', ALICUOTA_PENDIENTE: 'Alícuota',
  FISCAL_MAPEO: 'Mapeo de percepciones', SHARES_CONSULTA: 'No se pudo consultar Shares', SHARES_SIN_CONTROL: 'Sin control contra Shares',
};
const METODO_TXT = { plantilla: 'Con lo aprendido del proveedor (sin IA)', plantilla_pendiente: 'Aprendizaje pendiente', reglas: 'Reglas generales (sin IA)', ia: 'Con IA', manual: 'Carga manual', 'sin dato': 'Sin dato' };
async function adminRevision(el, dias = 30) {
  const r = await api('/api/admin/revision?dias=' + dias);
  const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '—';
  el.innerHTML = `<div class="acciones" style="justify-content:space-between;margin-bottom:14px"><p class="muted" style="margin:0">Facturas de Argentina recibidas en los últimos <b>${r.dias} días</b>: por qué cayeron a “Para revisar”. No cuenta lo que la app resolvió sola (duplicadas, ya en Shares, otro CUIT, no son facturas).</p>
      <select id="rv-dias">${[7, 30, 60, 90, 180].map(d => `<option value="${d}" ${d === r.dias ? 'selected' : ''}>Últimos ${d} días</option>`).join('')}</select></div>
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi"><div class="et">Recibidas</div><div class="val">${fmtNum.format(r.total)}</div></div>
      <div class="kpi"><div class="et">Cayeron a revisar</div><div class="val">${fmtNum.format(r.a_revisar)}</div><div class="sub">${pct(r.a_revisar, r.total)} del total</div></div>
      <div class="kpi"><div class="et">Procesadas automáticamente</div><div class="val">${fmtNum.format(r.total - r.a_revisar)}</div><div class="sub">${pct(r.total - r.a_revisar, r.total)}${r.solas ? ` · ${fmtNum.format(r.solas)} archivadas automáticamente` : ''}</div></div>
      <div class="kpi"><div class="et">Hoy en la bandeja</div><div class="val">${fmtNum.format(r.hoy || 0)}</div><div class="sub">pendientes ahora</div></div>
    </div>
    <h3 class="sub-t">Por motivo</h3>
    ${r.por_motivo.length ? `<div class="tabla-wrap"><table><thead><tr><th>Motivo</th><th class="num">Facturas</th><th class="num">Hoy</th><th class="num">Proveedores</th><th>Ejemplo (el más reciente)</th></tr></thead><tbody>
      ${r.por_motivo.map(x => `<tr><td><b>${esc(MOTIVO_TXT[x.codigo] || x.codigo)}</b><small class="sub-celda mono">${esc(x.codigo)}</small></td><td class="num">${x.n}</td><td class="num">${x.hoy || 0}</td><td class="num">${x.proveedores}</td><td class="small muted">${esc(String(x.ejemplo || '').slice(0, 140))}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">Ninguna cayó a revisar.</p>'}
    <h3 class="sub-t">Cómo se leyeron</h3>
    <div class="tabla-wrap"><table><thead><tr><th>Lectura</th><th class="num">Facturas</th><th class="num">A revisar</th><th class="num">%</th></tr></thead><tbody>
      ${r.por_metodo.map(x => `<tr><td>${esc(METODO_TXT[x.metodo] || x.metodo)}</td><td class="num">${x.n}</td><td class="num">${x.revisar}</td><td class="num">${pct(x.revisar, x.n)}</td></tr>`).join('')}
    </tbody></table></div>
    <h3 class="sub-t">Proveedores que más caen a revisar</h3>
    ${r.por_proveedor.length ? `<div class="tabla-wrap"><table><thead><tr><th>Proveedor</th><th class="num">Facturas</th><th class="num">A revisar</th><th>Aprendido</th><th>Motivos principales</th></tr></thead><tbody>
      ${r.por_proveedor.map(x => `<tr><td><b>${esc(x.proveedor || x.cuit)}</b><small class="sub-celda mono">${esc(fmtCuit(x.cuit))}</small></td><td class="num">${x.n}</td><td class="num">${x.revisar}</td>
        <td>${x.plantilla === 'activa' ? '<span class="badge b-ok">Sí</span>' : x.plantilla ? `<span class="badge b-normal">${esc(x.plantilla)}</span>` : '<span class="badge b-normal">No</span>'}</td>
        <td class="small">${esc(String(x.motivos || '').split(',').filter(Boolean).map(c => MOTIVO_TXT[c] || c).join(' · '))}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">—</p>'}
    <p class="small muted" style="margin-top:12px">“Aprendido” quiere decir que la app ya sabe leer las facturas de ese proveedor sin IA. Una factura puede tener más de un motivo.</p>`;
  $('#rv-dias', el).onchange = (e) => adminRevision(el, Number(e.target.value));
}

/* ==== Celular (2026-12-09, igual en todas las apps): en el celu cada tabla pasa a tarjetas. Esto le pone a cada
   celda el nombre de su columna (data-l) para que se lea "Columna ... valor". En la compu no cambia nada. ==== */
(function () {
  const celu = window.matchMedia('(max-width: 700px)');
  function etiquetar() {
    if (!celu.matches) return;
    document.querySelectorAll('table:not(.no-tarjeta):not(.tcelu)').forEach(t => {
      if (t.closest('.no-tarjeta, svg')) return;
      if (!t.tBodies.length || !t.offsetWidth) return;
      // Solo las que no entran: una tabla angosta que ya cabe en el celu queda como tabla
      const caja = t.parentElement;
      if (t.offsetWidth <= Math.min(caja ? caja.clientWidth : innerWidth, document.documentElement.clientWidth) + 2) return;
      t.classList.add('tcelu');
    });
    document.querySelectorAll('table.tcelu').forEach(t => {
      const cab = t.tHead && t.tHead.rows.length ? t.tHead.rows[t.tHead.rows.length - 1] : null;
      if (!cab) { t.querySelectorAll('td:not([data-l])').forEach(td => td.setAttribute('data-l', '')); return; }   // sin encabezado: cada celda en su renglón, sin nombre
      const nombres = [];
      for (const th of cab.cells) { const n = (th.textContent || '').replace(/[↑↓↕▲▼]/g, '').trim(); for (let i = 0; i < (th.colSpan || 1); i++) nombres.push(n); }
      for (const tb of [...t.tBodies, ...(t.tFoot ? [t.tFoot] : [])]) for (const tr of tb.rows) {
        let i = 0;
        for (const td of tr.cells) { if (!td.hasAttribute('data-l')) td.setAttribute('data-l', td.colSpan > 1 ? '' : (nombres[i] || '')); i += td.colSpan || 1; }
      }
    });
  }
  let pend = 0;
  const mo = new MutationObserver(() => { if (!pend) pend = requestAnimationFrame(() => { pend = 0; etiquetar(); }); });
  const arrancar = () => { etiquetar(); mo.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) arrancar(); else document.addEventListener('DOMContentLoaded', arrancar);
  celu.addEventListener?.('change', etiquetar);
})();
