/* diagrams.js — declarative chalkboard diagrams for lessons: Mermaid (handDrawn chalk flowcharts,
   sequences, state/node graphs), Packet (zero-library CSS Grid bit-field headers), Vega-Lite
   (data/comparison charts), and Function Plot (exact math curves, derivatives, tangent lines).
   External libraries are lazy-loaded only the first time a lesson actually uses that format. */
import { element } from './util.js';

export const DIAGRAM_FORMATS = new Set(['mermaid', 'packet', 'vega-lite', 'plot']);

const CHALK_PALETTE = ['#ffe58a', '#9be8ca', '#ff9ebb', '#a6d8ff', '#d5b8ff'];
const PACKET_TINT_CLASSES = ['pkt-lav', 'pkt-butter', 'pkt-blush', 'pkt-mint', 'pkt-sky'];
const MERMAID_URL = 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
const VEGA_SCRIPTS = [
  'https://cdn.jsdelivr.net/npm/vega@5/build/vega.min.js',
  'https://cdn.jsdelivr.net/npm/vega-lite@5/build/vega-lite.min.js',
  'https://cdn.jsdelivr.net/npm/vega-embed@6/build/vega-embed.min.js',
];
const FUNCTION_PLOT_SCRIPTS = [
  'https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js',
  'https://cdn.jsdelivr.net/npm/function-plot@1.25.0/dist/function-plot.js',
];

const loadedScripts = new Map();
let mermaidPromise = null;
let vegaPromise = null;
let functionPlotPromise = null;
let diagramCounter = 0;

function stripCodeFence(rawText) {
  const trimmed = String(rawText || '').trim();
  const match = trimmed.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/);
  return match ? match[1].trim() : trimmed;
}

function loadScriptOnce(url) {
  if (loadedScripts.has(url)) return loadedScripts.get(url);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = false;
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScripts.delete(url);
      reject(new Error(`Could not load ${url}`));
    };
    document.head.appendChild(script);
  });
  loadedScripts.set(url, promise);
  return promise;
}

async function ensureMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import(MERMAID_URL)
      .then((module) => {
        const mermaid = module.default || module;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          look: 'handDrawn',
          theme: 'base',
          htmlLabels: false,
          flowchart: {
            htmlLabels: false,
            useMaxWidth: true,
            padding: 22,
            nodeSpacing: 46,
            rankSpacing: 56,
            wrappingWidth: 260,
          },
          sequence: { useMaxWidth: true, boxMargin: 12, messageMargin: 36 },
          themeVariables: {
            fontFamily: '"Klee One", cursive',
            fontSize: '16px',
            background: 'transparent',
            primaryColor: '#356855',
            primaryTextColor: '#f7f7ef',
            primaryBorderColor: '#ffe58a',
            lineColor: '#f7f7ef',
            secondaryColor: '#3f5f68',
            secondaryTextColor: '#f7f7ef',
            secondaryBorderColor: '#9be8ca',
            tertiaryColor: '#4c4666',
            tertiaryTextColor: '#f7f7ef',
            tertiaryBorderColor: '#ff9ebb',
            actorBkg: '#356855',
            actorBorder: '#ffe58a',
            actorTextColor: '#f7f7ef',
            actorLineColor: 'rgba(247,247,239,0.55)',
            signalColor: '#f7f7ef',
            signalTextColor: '#ffe58a',
            labelBoxBkgColor: '#24483a',
            labelBoxBorderColor: '#9be8ca',
            labelTextColor: '#f7f7ef',
            noteBkgColor: '#fdf2c4',
            noteTextColor: '#3b3012',
            noteBorderColor: '#e5c158',
            clusterBkg: 'rgba(255,255,255,0.06)',
            clusterBorder: '#9be8ca',
            edgeLabelBackground: '#2a5444',
          },
        });
        return mermaid;
      })
      .catch((error) => {
        mermaidPromise = null;
        throw error;
      });
  }
  return mermaidPromise;
}

async function ensureVegaEmbed() {
  if (!vegaPromise) {
    vegaPromise = (async () => {
      for (const url of VEGA_SCRIPTS) {
        await loadScriptOnce(url);
      }
      if (!window.vegaEmbed) throw new Error('vegaEmbed did not initialize');
      return window.vegaEmbed;
    })().catch((error) => {
      vegaPromise = null;
      throw error;
    });
  }
  return vegaPromise;
}

async function ensureFunctionPlot() {
  if (!functionPlotPromise) {
    functionPlotPromise = (async () => {
      for (const url of FUNCTION_PLOT_SCRIPTS) {
        await loadScriptOnce(url);
      }
      const plotter = window.functionPlot && (window.functionPlot.default || window.functionPlot);
      if (typeof plotter !== 'function') throw new Error('functionPlot did not initialize');
      return plotter;
    })().catch((error) => {
      functionPlotPromise = null;
      throw error;
    });
  }
  return functionPlotPromise;
}

function showFallback(container, rawText, note = '') {
  container.replaceChildren();
  const wrapper = element('div', 'diagram-fallback');
  if (note) wrapper.appendChild(element('small', 'diagram-fallback-note', note));
  const codeBlock = element('pre', '', stripCodeFence(rawText));
  wrapper.appendChild(codeBlock);
  container.appendChild(wrapper);
}

/* ---------- packet (bit-field / header layout, zero external libraries) ---------- */
export function parsePacketRows(rawBody) {
  const cleaned = stripCodeFence(rawBody);
  if (!cleaned) return { width: 32, rows: [] };
  const rows = [];
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const cells = [];
    for (const rawCell of line.split('|')) {
      const part = rawCell.trim();
      if (!part) continue;
      const match = part.match(/^(.+?)\s*:\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*(?:bits?|b)?$/i);
      if (match) {
        const label = match[1].trim();
        const rangeEnd = match[3] ? parseInt(match[3], 10) : null;
        if (rangeEnd !== null) {
          cells.push({ label, bits: 16, bitNote: `${match[2]}–${match[3]}b` });
        } else {
          const bits = Math.max(1, Math.min(64, parseInt(match[2], 10)));
          cells.push({ label, bits, bitNote: `${bits}b` });
        }
      } else {
        cells.push({ label: part, bits: 32, bitNote: '' });
      }
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) return { width: 32, rows: [] };
  const rowTotals = rows.map((row) => row.reduce((sum, cell) => sum + cell.bits, 0));
  const maxTotal = Math.max(...rowTotals);
  const width = maxTotal <= 8 ? 8 : maxTotal <= 16 ? 16 : 32;
  return { width, rows };
}

function renderPacket(container, rawBody) {
  const { width, rows } = parsePacketRows(rawBody);
  if (!rows.length) {
    showFallback(container, rawBody);
    return;
  }
  container.replaceChildren();
  const wrapper = element('div', 'packet-stage');

  /* Bit-position ruler across the top (e.g. 0 ··· 15 ··· 31) */
  const ruler = element('div', 'packet-ruler');
  const midBit = Math.floor((width - 1) / 2);
  ruler.append(
    element('span', 'packet-tick', '0'),
    element('span', 'packet-tick packet-tick-mid', String(midBit)),
    element('span', 'packet-tick packet-tick-end', String(width - 1)),
  );
  wrapper.appendChild(ruler);

  const grid = element('div', 'packet-grid');
  grid.style.gridTemplateColumns = `repeat(${width}, minmax(0, 1fr))`;

  let colorIndex = 0;
  for (const row of rows) {
    const rowSum = row.reduce((sum, cell) => sum + cell.bits, 0);
    for (const cell of row) {
      const span = rowSum > width ? Math.max(1, Math.round((cell.bits / rowSum) * width)) : Math.min(width, cell.bits);
      const tint = PACKET_TINT_CLASSES[colorIndex % PACKET_TINT_CLASSES.length];
      colorIndex += 1;
      const box = element('div', `packet-cell ${tint}`);
      box.style.gridColumn = `span ${span}`;
      box.appendChild(element('span', 'packet-label', cell.label));
      if (cell.bitNote && !/\(\s*\d+/.test(cell.label)) {
        box.appendChild(element('small', 'packet-bits', cell.bitNote));
      }
      grid.appendChild(box);
    }
  }
  wrapper.appendChild(grid);
  container.appendChild(wrapper);
}

function expandMermaidViewBox(svgElement, margin = 14) {
  /* Mermaid's handDrawn Rough.js strokes and wider webfont glyphs can extend a few pixels outside
     the tight viewBox Mermaid computes; expanding viewBox to the real rendered bbox stops clipping. */
  try {
    const bbox = svgElement.getBBox();
    if (!bbox || !Number.isFinite(bbox.width) || bbox.width <= 0 || bbox.height <= 0) return;
    const rawViewBox = (svgElement.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    let minX = bbox.x;
    let minY = bbox.y;
    let maxX = bbox.x + bbox.width;
    let maxY = bbox.y + bbox.height;
    if (rawViewBox.length === 4 && rawViewBox.every(Number.isFinite)) {
      minX = Math.min(minX, rawViewBox[0]);
      minY = Math.min(minY, rawViewBox[1]);
      maxX = Math.max(maxX, rawViewBox[0] + rawViewBox[2]);
      maxY = Math.max(maxY, rawViewBox[1] + rawViewBox[3]);
    }
    const paddedX = Math.floor(minX - margin);
    const paddedY = Math.floor(minY - margin);
    const paddedWidth = Math.ceil(maxX - minX + margin * 2);
    const paddedHeight = Math.ceil(maxY - minY + margin * 2);
    svgElement.setAttribute('viewBox', `${paddedX} ${paddedY} ${paddedWidth} ${paddedHeight}`);
  } catch (bboxError) {
    /* getBBox can throw if the diagram is mounted inside a hidden tab; keep Mermaid's viewBox. */
  }
}

/* ---------- mermaid (handDrawn chalk flowcharts, sequences, state/node graphs) ---------- */
async function renderMermaid(container, rawBody) {
  const source = stripCodeFence(rawBody);
  if (!source) return;
  container.replaceChildren(element('div', 'diagram-loading', 'Drawing diagram…'));
  try {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    const mermaid = await ensureMermaid();
    diagramCounter += 1;
    const renderId = `netsan_mermaid_${diagramCounter}`;
    const { svg } = await mermaid.render(renderId, source);
    const stage = element('div', 'mermaid-stage');
    stage.innerHTML = svg;
    const svgElement = stage.querySelector('svg');
    if (svgElement) {
      svgElement.removeAttribute('height');
      svgElement.style.maxWidth = '100%';
      svgElement.style.height = 'auto';
      svgElement.style.overflow = 'visible';
    }
    container.replaceChildren(stage);
    if (svgElement) {
      expandMermaidViewBox(svgElement);
    }
  } catch (error) {
    showFallback(container, source, 'Could not render Mermaid diagram:');
  }
}

/* ---------- vega-lite (chalk-themed data & comparison charts) ---------- */
/* Auto-folds wide-format multi-series data (e.g. {t: 0, reno: 5, cubic: 7}) when a model omits
   Vega-Lite's `transform: [{fold: ...}]` and leaves encoding.y.field blank. */
function healWideVegaSpec(rawSpec) {
  const values = rawSpec.data && Array.isArray(rawSpec.data.values) ? rawSpec.data.values : null;
  const encoding = rawSpec.encoding && typeof rawSpec.encoding === 'object' ? rawSpec.encoding : null;
  if (!values || !values.length || !encoding || rawSpec.transform || rawSpec.layer) return rawSpec;
  const firstRow = values[0];
  if (!firstRow || typeof firstRow !== 'object') return rawSpec;
  const xField = encoding.x && encoding.x.field;
  const yField = encoding.y && encoding.y.field;
  if (!xField || (yField && yField in firstRow)) return rawSpec;
  const seriesFields = Object.keys(firstRow).filter((key) => key !== xField && typeof firstRow[key] === 'number');
  if (!seriesFields.length) return rawSpec;
  const colorField = (encoding.color && encoding.color.field) || 'series';
  const valueField = yField || 'value';
  return {
    ...rawSpec,
    transform: [{ fold: seriesFields, as: [colorField, valueField] }],
    encoding: {
      ...encoding,
      y: { type: 'quantitative', ...(encoding.y || {}), field: valueField },
      color: { type: 'nominal', title: null, ...(encoding.color || {}), field: colorField },
    },
  };
}

function applyChalkVegaTheme(rawSpec) {
  const healedSpec = healWideVegaSpec(rawSpec);
  const baseConfig = {
    font: 'Klee One',
    axis: {
      labelColor: '#f7f7ef',
      titleColor: '#ffe58a',
      labelFontSize: 13,
      titleFontSize: 14,
      gridColor: 'rgba(247,247,239,0.14)',
      domainColor: 'rgba(247,247,239,0.55)',
      tickColor: 'rgba(247,247,239,0.55)',
    },
    legend: {
      labelColor: '#f7f7ef',
      titleColor: '#ffe58a',
      labelFontSize: 13,
      orient: 'top',
      columnPadding: 24,
      labelLimit: 240,
    },
    title: {
      color: '#ffe58a',
      font: 'Klee One',
      fontSize: 16,
    },
    range: {
      category: CHALK_PALETTE,
    },
    mark: {
      color: '#ffe58a',
    },
    view: {
      stroke: 'transparent',
    },
  };
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
    width: 'container',
    height: 280,
    ...healedSpec,
    background: 'transparent',
    config: {
      ...baseConfig,
      ...(healedSpec.config || {}),
    },
  };
}

async function renderVegaLite(container, rawBody) {
  const source = stripCodeFence(rawBody);
  if (!source) return;
  let parsedSpec;
  try {
    parsedSpec = JSON.parse(source);
  } catch (error) {
    showFallback(container, source, 'Could not parse chart spec:');
    return;
  }
  if (!parsedSpec || typeof parsedSpec !== 'object') {
    showFallback(container, source);
    return;
  }
  container.replaceChildren(element('div', 'diagram-loading', 'Plotting chart…'));
  try {
    const vegaEmbed = await ensureVegaEmbed();
    const stage = element('div', 'vega-stage');
    container.replaceChildren(stage);
    await vegaEmbed(stage, applyChalkVegaTheme(parsedSpec), { actions: false, renderer: 'svg' });
  } catch (error) {
    showFallback(container, source, 'Could not render chart:');
  }
}

/* ---------- function-plot (exact math curves, derivatives, tangent lines) ---------- */
function normalizePlotSpec(rawSpec) {
  const rawData = Array.isArray(rawSpec.data) ? rawSpec.data : [];
  const data = rawData.map((entry, index) => {
    const item = typeof entry === 'string' ? { fn: entry } : { ...(entry || {}) };
    const color = item.color || CHALK_PALETTE[index % CHALK_PALETTE.length];
    const attributes = { 'stroke-width': 3, ...(item.attr || {}) };
    return { ...item, color, attr: attributes };
  });
  const xAxis = { ...(rawSpec.xAxis || {}) };
  const yAxis = { ...(rawSpec.yAxis || {}) };
  if (Array.isArray(rawSpec.xDomain) && !xAxis.domain) xAxis.domain = rawSpec.xDomain;
  if (Array.isArray(rawSpec.yDomain) && !yAxis.domain) yAxis.domain = rawSpec.yDomain;
  return {
    grid: true,
    disableZoom: true,
    width: 680,
    height: 300,
    ...rawSpec,
    xAxis,
    yAxis,
    data,
  };
}

async function renderPlot(container, rawBody) {
  const source = stripCodeFence(rawBody);
  if (!source) return;
  let parsedSpec;
  try {
    parsedSpec = JSON.parse(source);
  } catch (error) {
    showFallback(container, source, 'Could not parse plot spec:');
    return;
  }
  if (!parsedSpec || typeof parsedSpec !== 'object') {
    showFallback(container, source);
    return;
  }
  container.replaceChildren(element('div', 'diagram-loading', 'Plotting curve…'));
  try {
    const plotter = await ensureFunctionPlot();
    const stage = element('div', 'fplot-stage');
    container.replaceChildren(stage);
    const availableWidth = Math.max(360, Math.min(760, Math.round((container.clientWidth || 660) - 12)));
    const options = normalizePlotSpec(parsedSpec);
    options.target = stage;
    options.width = availableWidth;
    plotter(options);
    stage.querySelectorAll('svg path.area').forEach((path) => {
      path.style.fill = 'rgba(255, 229, 138, 0.14)';
    });
    stage.querySelectorAll('svg .derivative path').forEach((path) => {
      path.style.stroke = '#ff9ebb';
      path.style.strokeWidth = '3px';
    });
    const svgElement = stage.querySelector('svg');
    if (svgElement) {
      svgElement.setAttribute('viewBox', `0 0 ${options.width} ${options.height}`);
      svgElement.style.width = '100%';
      svgElement.style.height = 'auto';
    }
  } catch (error) {
    showFallback(container, source, 'Could not render math plot:');
  }
}

export function renderDiagram(container, format, rawBody) {
  if (format === 'packet') {
    renderPacket(container, rawBody);
    return;
  }
  if (format === 'mermaid') {
    renderMermaid(container, rawBody);
    return;
  }
  if (format === 'vega-lite') {
    renderVegaLite(container, rawBody);
    return;
  }
  if (format === 'plot') {
    renderPlot(container, rawBody);
  }
}
