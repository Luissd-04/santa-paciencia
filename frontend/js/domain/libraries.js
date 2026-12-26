// Estado privado; interface partilhada em AppModules.core.
(() => {
AppModules.define('core', {
  ensureLibrary: { get: () => ensureLibrary },
  loadLibrary: { get: () => loadLibrary },
});

// Lista fechada de recursos, todos servidos pela própria app (js/vendor, css/vendor):
// os URLs nunca vêm de dados introduzidos pelo utilizador.
const optionalAssets = {
  "chart": {
    "url": "/js/vendor/chart.js-4.4.0.umd.js"
  },
  "xlsx": {
    "url": "/js/vendor/xlsx-0.20.3.min.js"
  },
  "pdf": {
    "url": "/js/vendor/jspdf-4.2.1.umd.min.js"
  },
  "pdfTable": {
    "url": "/js/vendor/jspdf-autotable-5.0.8.min.js"
  },
  "mapCss": {
    "url": "/css/vendor/leaflet-1.9.4/leaflet.css",
    "css": true
  },
  "map": {
    "url": "/js/vendor/leaflet-1.9.4.js"
  }
};
const optionalAssetRequests = new Map();
const optionalLibraries = {
  xlsx: { assets: ['xlsx'], ready: () => !!window.XLSX },
  pdf: { assets: ['pdf', 'pdfTable'], ready: () => !!window.jspdf?.jsPDF?.API?.autoTable },
  chart: { assets: ['chart'], ready: () => !!window.Chart },
  map: { assets: ['mapCss', 'map'], ready: () => !!window.L },
};

function loadOptionalAsset(name) {
  if (optionalAssetRequests.has(name)) return optionalAssetRequests.get(name);
  const asset = optionalAssets[name];
  const request = new Promise((resolve, reject) => {
    const element = document.createElement(asset.css ? 'link' : 'script');
    if (asset.css) { element.rel = 'stylesheet'; element.href = asset.url; }
    else { element.src = asset.url; element.async = true; }
    const timer = setTimeout(() => fail(), 30000);
    const fail = () => {
      clearTimeout(timer); element.onload = null; element.onerror = null; element.remove();
      optionalAssetRequests.delete(name);
      reject(new Error('Não foi possível carregar os recursos. Verifica a ligação e tenta novamente.'));
    };
    element.onload = () => { clearTimeout(timer); element.onload = null; element.onerror = null; resolve(); };
    element.onerror = fail;
    document.head.appendChild(element);
  });
  optionalAssetRequests.set(name, request);
  return request;
}

async function loadLibrary(name) {
  const library = optionalLibraries[name];
  if (!library) throw new Error('Biblioteca desconhecida.');
  if (library.ready()) return;
  // O plugin PDF depende do jsPDF já executado.
  for (const asset of library.assets) await loadOptionalAsset(asset);
  if (!library.ready()) {
    for (const asset of library.assets) optionalAssetRequests.delete(asset);
    throw new Error('O recurso não ficou disponível. Tenta novamente.');
  }
}

async function ensureLibrary(name) {
  try { await loadLibrary(name); return true; }
  catch (error) { AppModules.core.toast(error.message, 'error'); return false; }
}

})();
