/* ============================================================================
 *  SECOP II — Auditoría Social del Gasto Público
 *  Renderizador de visualizaciones D3.js v7 + d3-sankey
 *
 *  Requisitos en el HTML (en este orden):
 *    <script src="https://d3js.org/d3.v7.min.js"></script>
 *    <script src="https://unpkg.com/d3-sankey@0.12"></script>
 *    <script src="script.js" defer></script>
 *
 *  Contenedores esperados (cada uno con dimensiones definidas en CSS):
 *    #grafica-sankey            — Sankey: entidad → proveedor
 *    #grafica-red               — Grafo de proveedores entrelazados
 *    #grafica-arc               — Arc diagram de entidades
 *    #grafica-slope             — Slope chart 2024 vs 2025
 *    #grafica-cartograma        — Cartograma departamental
 *    #grafica-dot-density       — Dot density + competencia por departamento
 *    #grafica-pareto            — Pareto del "1%"
 *    #grafica-packed-circles    — Packed circles de entidades
 *    #grafica-anomalias         — Beeswarm de anomalías
 *
 *  Datos esperados en ./output_d3/ (relativos a index.html):
 *    sankey_data.json, network_data.json, arc_data.json, slope_data.csv,
 *    cartograma_data.csv, dot_density_data.csv, pareto_data.csv,
 *    pareto_stats.json, packed_circles_data.json,
 *    anomalias_detalle.csv, anomalias_resumen.json
 * ============================================================================ */

'use strict';

/* ---------------------------------------------------------------------------
 * 1. PALETA INSTITUCIONAL — Finanzas Públicas
 * Tonos principales: azules pizarra (estabilidad, gasto general)
 * Acentos: oro envejecido (énfasis, top 1%), terracota (contracción/alerta),
 *          verde esmeralda apagado (crecimiento)
 * --------------------------------------------------------------------------- */
const PALETTE = {
  // Fondos / superficies — paleta clara, cálida, minimalista
  bg:           '#fbfaf7',
  surface:      '#f3efe7',
  surfaceAlt:   '#e8e2d5',

  // Tinta — gris cálido en lugar de negro puro
  ink:          '#1f1d1a',
  inkMuted:     '#555048',
  inkSubtle:    '#8e887e',

  // Acción / acentos principales (azul pizarra suave)
  primary:      '#6b8db4',
  primaryDeep:  '#3e5a7d',
  primaryLight: '#9eb8d4',

  // Crecimiento / positivo (verde salvia)
  positive:     '#6a9b81',
  positiveLight:'#a8cdb8',

  // Contracción / negativo / alerta (terracota suave)
  negative:     '#b86a4f',
  negativeLight:'#dba896',

  // Énfasis editorial (oro pastel)
  accent:       '#c79968',
  accentLight:  '#e0b988',
  accentDeep:   '#8c6a3f',

  // Escala secuencial light→deep (mapas, heatmaps)
  sequential:   ['#f0f5fa', '#dde7f0', '#b5cce4', '#8aabcf', '#5a7ba0', '#3a5a7d'],

  // Escala categórica para modalidades (8 modalidades del SECOP)
  categorical:  ['#6b8db4', '#c87a5e', '#7aa68c', '#c79968', '#9b85b5',
                 '#73a3a3', '#b08560', '#8b8b8b'],

  // Comunidades del grafo (Louvain): hasta 12 grupos
  community:    ['#6b8db4', '#c87a5e', '#7aa68c', '#c79968', '#9b85b5',
                 '#73a3a3', '#b08560', '#a8cdb8', '#dba896', '#9eb8d4',
                 '#bda3cf', '#b08560']
};

/* ---------------------------------------------------------------------------
 * 2. UTILIDADES COMPARTIDAS
 * --------------------------------------------------------------------------- */
const DATA_DIR = './output_secop_d3/';

const fmt = {
  cop: d3.format('$,.0f'),
  copCompact: (v) => {
    if (v == null || isNaN(v)) return '—';
    const abs = Math.abs(v);
    if (abs >= 1e12) return `$${(v / 1e12).toFixed(2)} B`;
    if (abs >= 1e9)  return `$${(v / 1e9).toFixed(2)} MM`;
    if (abs >= 1e6)  return `$${(v / 1e6).toFixed(1)} M`;
    if (abs >= 1e3)  return `$${(v / 1e3).toFixed(0)} K`;
    return `$${v.toFixed(0)}`;
  },
  pct: d3.format('+.1%'),
  pctRaw: d3.format('.1%'),
  int: d3.format(',.0f'),
  num: d3.format(',.2f')
};

// Tooltip único reutilizado por todas las gráficas
const tooltip = d3.select('body').append('div')
  .attr('class', 'secop-tooltip')
  .style('position', 'absolute')
  .style('pointer-events', 'none')
  .style('opacity', 0)
  .style('background', '#ffffff')
  .style('color', PALETTE.ink)
  .style('border', `1px solid ${PALETTE.surfaceAlt}`)
  .style('border-radius', '12px')
  .style('padding', '12px 16px')
  .style('font-family', 'system-ui, -apple-system, sans-serif')
  .style('font-size', '12.5px')
  .style('line-height', '1.55')
  .style('max-width', '340px')
  .style('box-shadow', '0 20px 50px rgba(60, 50, 30, 0.20), 0 4px 12px rgba(60, 50, 30, 0.10)')
  .style('z-index', 1000);

function showTooltip(html, event) {
  tooltip.html(html)
    .style('left', (event.pageX + 14) + 'px')
    .style('top',  (event.pageY - 10) + 'px')
    .transition().duration(120).style('opacity', 1);
}

function hideTooltip() {
  tooltip.transition().duration(180).style('opacity', 0);
}

// Mide el contenedor y devuelve {width, height, margin}
function measureContainer(selector, defaultHeight = 520) {
  const node = document.querySelector(selector);
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  const width = rect.width || 800;
  const height = rect.height || defaultHeight;
  return { width, height };
}

// Limpia contenedor antes de re-renderizar; también borra cualquier toolbar de filtro
// asociado al mismo .scrolly__figure para evitar duplicados en re-renders.
function clearContainer(selector) {
  d3.select(selector).selectAll('*').remove();
  const node = document.querySelector(selector);
  const fig = node ? node.closest('.scrolly__figure') : null;
  if (fig) {
    const bar = fig.querySelector(':scope > .scrolly__figure-toolbar');
    if (bar) bar.remove();
  }
}

// Trunca texto largo manteniendo legibilidad
function truncate(s, max = 28) {
  if (!s) return '';
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

// Crea un selector de filtro en una barra superior dedicada (NO se monta sobre los datos).
// Si no hay .scrolly__figure padre, cae al modo flotante absoluto sobre el contenedor.
function createSelector(containerSel, { label, options, value, onChange }) {
  const node = document.querySelector(containerSel);
  const fig = node ? node.closest('.scrolly__figure') : null;
  let host;
  if (fig) {
    let bar = fig.querySelector(':scope > .scrolly__figure-toolbar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'scrolly__figure-toolbar';
      fig.insertBefore(bar, fig.firstChild);
    }
    host = d3.select(bar);
  } else {
    host = d3.select(containerSel);
  }
  const wrap = host.append('div').attr('class', 'viz-control');
  const id   = 'sel-' + Math.random().toString(36).slice(2, 9);
  wrap.append('label').attr('for', id).text(label);
  const sel = wrap.append('select').attr('id', id);
  sel.selectAll('option')
    .data(options)
    .join('option')
      .attr('value', d => d.value)
      .property('selected', d => d.value === value)
      .text(d => d.label);
  sel.on('change', function () { onChange(this.value); });
  return sel;
}

/* ---------------------------------------------------------------------------
 * 3. GRÁFICA 1 — SANKEY: Contratadores favoritos
 * Datos: sankey_data.json → {nodes:[{id,name,type}], links:[{source,target,value,n_contratos}]}
 * --------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------
 * 4. GRÁFICA 2 — GRAFO DE RED: Proveedores entrelazados
 * Datos: network_data.json → {nodes:[{id,group,valor_total,n_contratos,degree}], links:[{source,target,value}]}
 * --------------------------------------------------------------------------- */
async function renderNetwork(selector = '#grafica-red') {
  const dims = measureContainer(selector, 640);
  if (!dims) return;
  clearContainer(selector);

  const data = await d3.json(DATA_DIR + 'network_data.json');

  const svg = d3.select(selector).append('svg')
    .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
    .style('width', '100%').style('height', '100%')
    .style('background', 'transparent');

  // Zoom / pan
  const zoomLayer = svg.append('g');
  svg.call(d3.zoom().scaleExtent([0.3, 4])
    .on('zoom', (e) => zoomLayer.attr('transform', e.transform)));

  // Escalas
  const radius = d3.scaleSqrt()
    .domain([0, d3.max(data.nodes, d => d.valor_total) || 1])
    .range([3, 22]);

  const colorByGroup = (g) => PALETTE.community[g % PALETTE.community.length];

  const linkOpacity = d3.scaleLinear()
    .domain(d3.extent(data.links, d => d.value))
    .range([0.08, 0.55]);

  // Deep copy
  const nodes = data.nodes.map(d => ({ ...d }));
  const links = data.links.map(d => ({ ...d }));

  // Simulación force-directed
  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links)
      .id(d => d.id)
      .distance(d => 80 / Math.sqrt(d.value || 1))
      .strength(0.4))
    .force('charge', d3.forceManyBody().strength(-180))
    .force('center', d3.forceCenter(dims.width / 2, dims.height / 2))
    .force('collide', d3.forceCollide().radius(d => radius(d.valor_total) + 2))
    .alphaDecay(0.025);

  const link = zoomLayer.append('g')
    .selectAll('line')
    .data(links)
    .join('line')
      .attr('stroke', PALETTE.primaryLight)
      .attr('stroke-opacity', d => linkOpacity(d.value))
      .attr('stroke-width', d => Math.sqrt(d.value));

  const node = zoomLayer.append('g')
    .selectAll('circle')
    .data(nodes)
    .join('circle')
      .attr('r', d => radius(d.valor_total))
      .attr('fill', d => colorByGroup(d.group))
      .attr('stroke', PALETTE.bg)
      .attr('stroke-width', 1.2)
      .style('cursor', 'grab')
      .call(drag(sim));

  node
    .on('mouseover', function (event, d) {
      d3.select(this).attr('stroke', PALETTE.accent).attr('stroke-width', 2);
      // Resaltar enlaces conectados
      link.attr('stroke-opacity', l =>
        (l.source.id === d.id || l.target.id === d.id) ? 0.85 : 0.04);
      showTooltip(`
        <strong style="color:${colorByGroup(d.group)}">${d.id}</strong><br>
        <span style="color:${PALETTE.inkMuted}">Comunidad:</span> ${d.group}<br>
        <span style="color:${PALETTE.inkMuted}">Adjudicado:</span> ${fmt.copCompact(d.valor_total)}<br>
        <span style="color:${PALETTE.inkMuted}">Contratos:</span> ${fmt.int(d.n_contratos)}<br>
        <span style="color:${PALETTE.inkMuted}">Conexiones:</span> ${d.degree}
      `, event);
    })
    .on('mouseout', function (event, d) {
      d3.select(this).attr('stroke', PALETTE.bg).attr('stroke-width', 1.2);
      link.attr('stroke-opacity', l => linkOpacity(l.value));
      hideTooltip();
    });

  sim.on('tick', () => {
    link
      .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
      .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    node.attr('cx', d => d.x).attr('cy', d => d.y);
  });

  function drag(simulation) {
    return d3.drag()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x; d.fy = d.y;
      })
      .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y; })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null; d.fy = null;
      });
  }

  attachZoom(svg, zoomG);
}

/* ---------------------------------------------------------------------------
 * 5. GRÁFICA 3 — ARC DIAGRAM: Procedimientos licitatorios
 * Datos: arc_data.json → {entities:[{id,name,x_index,total,n_contratos}], arcs:[{source,target,weight,valor,providers}]}
 * --------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------
 * 6. GRÁFICA 4 — SLOPE CHART: Orientación del gasto 2024 vs 2025
 * Datos: slope_data.csv
 * --------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------
 * 7. GRÁFICA 5 — CARTOGRAMA: Presupuesto por departamento
 * Datos: cartograma_data.csv
 * Implementación: barras agrupadas pareadas (absoluto + per cápita) ordenadas
 * por valor absoluto. Es un cartograma estadístico (sin geografía real)
 * que cumple el objetivo del PR1: comparar absoluto vs per cápita.
 * --------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------
 * 8. GRÁFICA 6 — DOT DENSITY / BUBBLE MATRIX por departamento × modalidad
 *    Doble codificación: tamaño = n_contratos, color = tasa de competencia.
 * Datos: dot_density_data.csv
 * --------------------------------------------------------------------------- */
async function renderDotDensity(selector = '#grafica-dot-density') {
  clearContainer(selector);

  const raw = await d3.csv(DATA_DIR + 'dot_density_data.csv', d => ({
    departamento:    d.departamento || d.departamento_norm,
    modalidad:       d.modalidad,
    n_contratos:     +d.n_contratos,
    n_proveedores:   +d.n_proveedores,
    valor_total:     +d.valor_total,
    tasa_competencia:+d.tasa_competencia_avg,
    proveedores_inv: +d.proveedores_invitados_avg,
    respuestas:      +d.respuestas_avg
  }));

  const grouped = d3.rollups(raw,
    v => ({
      n_contratos:      d3.sum(v, d => d.n_contratos),
      n_proveedores:    d3.sum(v, d => d.n_proveedores),
      valor_total:      d3.sum(v, d => d.valor_total),
      tasa_competencia: d3.mean(v.filter(d => !isNaN(d.tasa_competencia)), d => d.tasa_competencia)
    }),
    d => d.departamento, d => d.modalidad
  ).flatMap(([dep, mods]) => mods.map(([mod, m]) => ({ departamento: dep, modalidad: mod, ...m })));

  const allDeptOrder = Array.from(d3.rollup(grouped, v => d3.sum(v, d => d.valor_total), d => d.departamento))
    .sort((a, b) => d3.descending(a[1], b[1])).map(d => d[0]);

  createSelector(selector, {
    label: 'Mostrar',
    options: [
      { value: '10', label: 'Top 10 departamentos' },
      { value: '15', label: 'Top 15 departamentos' },
      { value: '20', label: 'Top 20 departamentos' },
      { value: '0',  label: 'Todos los departamentos' }
    ],
    value: '15',
    onChange: v => draw(+v)
  });

  const dims = measureContainer(selector, 700);
  if (!dims) return;

  function draw(topN) {
    d3.select(selector).select('svg').remove();

    const deptOrder = (topN > 0) ? allDeptOrder.slice(0, topN) : allDeptOrder;
    const deptSet   = new Set(deptOrder);
    const dataF     = grouped.filter(d => deptSet.has(d.departamento));

    const modOrder = Array.from(d3.rollup(dataF, v => d3.sum(v, d => d.n_contratos), d => d.modalidad))
      .sort((a, b) => d3.descending(a[1], b[1])).map(d => d[0]);

    const margin = { top: 140, right: 40, bottom: 90, left: 180 };
    const innerW = dims.width - margin.left - margin.right;
    const innerH = dims.height - margin.top - margin.bottom;

    const svg = d3.select(selector).append('svg')
      .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
      .style('width', '100%').style('height', '100%')
      .style('background', 'transparent');

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleBand().domain(modOrder).range([0, innerW]).padding(0.15);
    const y = d3.scaleBand().domain(deptOrder).range([0, innerH]).padding(0.15);

    const rMax = Math.min(x.bandwidth(), y.bandwidth()) / 2 - 2;
    const r = d3.scaleSqrt()
      .domain([0, d3.max(dataF, d => d.n_contratos)])
      .range([3, rMax]);

    const compExtent = d3.extent(dataF.filter(d => !isNaN(d.tasa_competencia)), d => d.tasa_competencia);
    const color = d3.scaleLinear()
      .domain([compExtent[0] || 0, ((compExtent[0] || 0) + (compExtent[1] || 1)) / 2, compExtent[1] || 1])
      .range([PALETTE.negative, PALETTE.inkMuted, PALETTE.positive])
      .interpolate(d3.interpolateRgb);

    g.append('g').selectAll('line.gx')
      .data(modOrder).join('line').attr('class', 'gx')
        .attr('x1', d => x(d) + x.bandwidth() / 2).attr('x2', d => x(d) + x.bandwidth() / 2)
        .attr('y1', 0).attr('y2', innerH)
        .attr('stroke', PALETTE.surfaceAlt).attr('stroke-width', 0.5);

    g.append('g').selectAll('circle.bubble')
      .data(dataF.filter(d => d.n_contratos > 0))
      .join('circle').attr('class', 'bubble')
        .attr('cx', d => x(d.modalidad) + x.bandwidth() / 2)
        .attr('cy', d => y(d.departamento) + y.bandwidth() / 2)
        .attr('r', d => r(d.n_contratos))
        .attr('fill', d => isNaN(d.tasa_competencia) ? PALETTE.inkSubtle : color(d.tasa_competencia))
        .attr('opacity', 0.85)
        .attr('stroke', PALETTE.bg).attr('stroke-width', 0.5)
        .on('mouseover', function (event, d) {
          d3.select(this).attr('opacity', 1).attr('stroke-width', 1.5);
          const compTxt = isNaN(d.tasa_competencia)
            ? '<em style="color:'+PALETTE.inkSubtle+'">sin datos</em>'
            : fmt.num(d.tasa_competencia);
          showTooltip(`
            <strong>${d.departamento}</strong><br>
            <strong style="color:${PALETTE.accentDeep}">${d.modalidad}</strong><br>
            <span style="color:${PALETTE.inkMuted}">Contratos:</span> ${fmt.int(d.n_contratos)}<br>
            <span style="color:${PALETTE.inkMuted}">Proveedores únicos:</span> ${fmt.int(d.n_proveedores)}<br>
            <span style="color:${PALETTE.inkMuted}">Valor total:</span> ${fmt.copCompact(d.valor_total)}<br>
            <span style="color:${PALETTE.inkMuted}">Tasa de competencia:</span> ${compTxt}
          `, event);
        })
        .on('mouseout', function () {
          d3.select(this).attr('opacity', 0.85).attr('stroke-width', 0.5);
          hideTooltip();
        });

    g.append('g').selectAll('text.dep')
      .data(deptOrder).join('text').attr('class', 'dep')
        .attr('x', -10).attr('y', d => y(d) + y.bandwidth() / 2)
        .attr('dy', '0.35em').attr('text-anchor', 'end')
        .attr('fill', PALETTE.ink)
        .style('font-family', 'system-ui, sans-serif').style('font-size', '10.5px')
        .text(d => truncate(d, 24));

    g.append('g').selectAll('text.mod')
      .data(modOrder).join('text').attr('class', 'mod')
        .attr('transform', d => `translate(${x(d) + x.bandwidth() / 2},-8) rotate(-32)`)
        .attr('text-anchor', 'start')
        .attr('fill', PALETTE.inkMuted)
        .style('font-family', 'system-ui, sans-serif').style('font-size', '10.5px')
        .text(d => truncate(d, 32));

    renderDotDensityLegend(svg, dims, margin, color, compExtent, r);
  }

  draw(15);
}

function renderDotDensityLegend(svg, dims, margin, color, compExtent, r) {
  const innerW = dims.width - margin.left - margin.right;
  // Layout horizontal centrado en la franja inferior, fuera del área de datos
  const colorBlockW = 200;
  const sizeBlockW  = 180;
  const gap         = 70;
  const totalW      = colorBlockW + gap + sizeBlockW;
  const startX      = margin.left + Math.max(0, (innerW - totalW) / 2);
  const baseY       = dims.height - margin.bottom + 36;

  // === Bloque 1: tasa de competencia (gradiente) ===
  const defs = svg.append('defs');
  const grad = defs.append('linearGradient').attr('id', 'comp-grad');
  grad.append('stop').attr('offset', '0%').attr('stop-color', PALETTE.negative);
  grad.append('stop').attr('offset', '50%').attr('stop-color', PALETTE.inkMuted);
  grad.append('stop').attr('offset', '100%').attr('stop-color', PALETTE.positive);

  const lx = startX, ly = baseY;
  svg.append('text').attr('x', lx).attr('y', ly - 6)
    .attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
    .style('font-weight', '600').style('letter-spacing', '0.08em')
    .text('TASA DE COMPETENCIA');

  svg.append('rect').attr('x', lx).attr('y', ly).attr('width', colorBlockW).attr('height', 10)
    .attr('rx', 5).attr('fill', 'url(#comp-grad)');

  svg.append('text').attr('x', lx).attr('y', ly + 22)
    .attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '9.5px')
    .text(fmt.num(compExtent[0] || 0));
  svg.append('text').attr('x', lx + colorBlockW).attr('y', ly + 22)
    .attr('text-anchor', 'end').attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '9.5px')
    .text(fmt.num(compExtent[1] || 1));

  // === Bloque 2: tamaño = nº de contratos ===
  const sx = startX + colorBlockW + gap;
  svg.append('text').attr('x', sx).attr('y', ly - 6)
    .attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
    .style('font-weight', '600').style('letter-spacing', '0.08em')
    .text('N° CONTRATOS');

  const sizes = [r.domain()[1] * 0.1, r.domain()[1] * 0.4, r.domain()[1]];
  const slotW = sizeBlockW / sizes.length;
  sizes.forEach((v, i) => {
    const cx = sx + slotW * (i + 0.5);
    svg.append('circle').attr('cx', cx).attr('cy', ly + 8).attr('r', r(v))
      .attr('fill', 'none').attr('stroke', PALETTE.inkMuted).attr('stroke-width', 1);
    svg.append('text').attr('x', cx).attr('y', ly + 28)
      .attr('text-anchor', 'middle').attr('fill', PALETTE.inkMuted)
      .style('font-family', 'system-ui, sans-serif').style('font-size', '9.5px')
      .text(fmt.int(v));
  });
}

/* ---------------------------------------------------------------------------
 * 9. GRÁFICA 7 — PARETO: El "1%" de la contratación pública
 * Datos: pareto_data.csv + pareto_stats.json
 * Renderizado como área acumulada + línea Lorenz + anotaciones en 80/95/99
 * --------------------------------------------------------------------------- */
async function renderPareto(selector = '#grafica-pareto') {
  const dims = measureContainer(selector, 560);
  if (!dims) return;
  clearContainer(selector);

  const [raw, stats] = await Promise.all([
    d3.csv(DATA_DIR + 'pareto_data.csv', d => ({
      proveedor: d.proveedor,
      valor: +d.valor,
      pct_proveedor: +d.pct_proveedor,
      pct_acum: +d.pct_acum,
      rank: +d.rank
    })),
    d3.json(DATA_DIR + 'pareto_stats.json')
  ]);

  const margin = { top: 70, right: 40, bottom: 60, left: 70 };
  const innerW = dims.width - margin.left - margin.right;
  const innerH = dims.height - margin.top - margin.bottom;

  const svg = d3.select(selector).append('svg')
    .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
    .style('width', '100%').style('height', '100%')
    .style('background', 'transparent');

  const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

  const x = d3.scaleLinear().domain([0, 100]).range([0, innerW]);
  const y = d3.scaleLinear().domain([0, 100]).range([innerH, 0]);

  // Diagonal de equidistribución
  g.append('line')
    .attr('x1', 0).attr('y1', innerH).attr('x2', innerW).attr('y2', 0)
    .attr('stroke', PALETTE.inkSubtle)
    .attr('stroke-width', 1).attr('stroke-dasharray', '4 4');

  // Área Pareto
  const area = d3.area()
    .x(d => x(d.pct_proveedor))
    .y0(innerH)
    .y1(d => y(d.pct_acum))
    .curve(d3.curveMonotoneX);

  g.append('path').datum(raw)
    .attr('d', area)
    .attr('fill', PALETTE.primary)
    .attr('opacity', 0.4);

  // Línea Pareto
  const line = d3.line()
    .x(d => x(d.pct_proveedor))
    .y(d => y(d.pct_acum))
    .curve(d3.curveMonotoneX);

  g.append('path').datum(raw)
    .attr('d', line)
    .attr('fill', 'none')
    .attr('stroke', PALETTE.accent)
    .attr('stroke-width', 2.5);

  // Anotaciones 80 / 95 / 99
  const milestones = [
    { pct: 80, val: stats.pct_provs_para_80pct, color: PALETTE.accentLight,   label: '80%' },
    { pct: 95, val: stats.pct_provs_para_95pct, color: PALETTE.negativeLight, label: '95%' },
    { pct: 99, val: stats.pct_provs_para_99pct, color: PALETTE.negative,      label: '99%' }
  ];

  // Pill "Top 1%" — POR FUERA del área de datos, en el margen superior del SVG
  const top1pct = stats.pct_valor_top_1pct_provs;
  if (isFinite(top1pct)) {
    const callout = `Top 1% de proveedores = ${top1pct.toFixed(1)}% del gasto público`;
    const padX = 14, padY = 7;
    const pillGroup = svg.append('g')
      .attr('transform', `translate(${dims.width - margin.right},${margin.top - 22})`);
    const pillText = pillGroup.append('text')
      .attr('text-anchor', 'end').attr('dy', '0.32em')
      .attr('fill', '#ffffff')
      .style('font-family', 'system-ui, sans-serif').style('font-size', '13px')
      .style('font-weight', '700')
      .text(callout);
    const pbb = pillText.node().getBBox();
    pillGroup.insert('rect', 'text')
      .attr('x', pbb.x - padX).attr('y', pbb.y - padY)
      .attr('width', pbb.width + 2 * padX).attr('height', pbb.height + 2 * padY)
      .attr('rx', 12)
      .attr('fill', PALETTE.primaryDeep);
  }

  // Hitos: líneas guía, círculo y label con dodge vertical entre milestones
  const milestoneBoxes = [];
  const boxOverlap = (a, b, pad = 4) =>
    a.x < b.x + b.w + pad && a.x + a.w + pad > b.x &&
    a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

  const orderedMilestones = milestones
    .filter(m => isFinite(m.val))
    .slice()
    .sort((a, b) => b.pct - a.pct);

  orderedMilestones.forEach(m => {
    const ax = x(m.val), ay = y(m.pct);

    g.append('line')
      .attr('x1', ax).attr('x2', ax).attr('y1', ay).attr('y2', innerH)
      .attr('stroke', m.color).attr('stroke-width', 1.2).attr('stroke-dasharray', '3 3');
    g.append('line')
      .attr('x1', 0).attr('x2', ax).attr('y1', ay).attr('y2', ay)
      .attr('stroke', m.color).attr('stroke-width', 1.2).attr('stroke-dasharray', '3 3');
    g.append('circle').attr('cx', ax).attr('cy', ay)
      .attr('r', 6).attr('fill', m.color).attr('stroke', '#ffffff').attr('stroke-width', 2);

    // Anchor lateral según posición horizontal del punto
    const rightSide = ax > innerW * 0.65;
    const tx = rightSide ? ax - 12 : ax + 12;
    const textAnchor = rightSide ? 'end' : 'start';
    let ty = ay + 18; // por defecto BAJO el punto (siempre dentro del plot)

    const txt = g.append('text')
      .attr('x', tx).attr('y', ty).attr('text-anchor', textAnchor)
      .attr('fill', PALETTE.ink)
      .attr('stroke', '#ffffff').attr('stroke-width', 4).attr('paint-order', 'stroke fill')
      .style('font-family', 'system-ui, sans-serif').style('font-size', '12.5px')
      .style('font-weight', '700')
      .text(`${m.val.toFixed(1)}% de proveedores → ${m.label} del valor`);

    // Dodge vertical solo entre milestones; clip al área del plot
    let bb = txt.node().getBBox();
    let tries = 0;
    while (milestoneBoxes.some(p => boxOverlap(bb, p)) && tries < 10) {
      ty += 20;
      if (ty > innerH - 10) { ty -= 20; break; }
      txt.attr('y', ty);
      bb = txt.node().getBBox();
      tries++;
    }
    milestoneBoxes.push({ x: bb.x, y: bb.y, w: bb.width, h: bb.height });

    // Leader line si el label se separó del ancla
    if (ty - (ay + 18) > 14) {
      g.insert('line', 'text')
        .attr('x1', ax).attr('y1', ay + 8)
        .attr('x2', tx + (rightSide ? 4 : -4)).attr('y2', ty - 4)
        .attr('stroke', m.color).attr('stroke-width', 0.9).attr('stroke-opacity', 0.55);
    }
  });

  

  // Ejes — renderizados primero para garantizar que ningún label los cubra
  const xAxis = d3.axisBottom(x).ticks(10).tickFormat(d => d + '%');
  const yAxis = d3.axisLeft(y).ticks(10).tickFormat(d => d + '%');

  g.append('g').attr('transform', `translate(0,${innerH})`).call(xAxis)
    .call(s => s.selectAll('text, line, path').attr('stroke', PALETTE.inkMuted).attr('fill', PALETTE.inkMuted));
  g.append('g').call(yAxis)
    .call(s => s.selectAll('text, line, path').attr('stroke', PALETTE.inkMuted).attr('fill', PALETTE.inkMuted));

  g.append('text').attr('x', innerW / 2).attr('y', innerH + 45)
    .attr('text-anchor', 'middle').attr('fill', PALETTE.ink)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '12px')
    .text('% acumulado de proveedores (ordenados de mayor a menor)');

  g.append('text').attr('transform', `translate(-50,${innerH / 2}) rotate(-90)`)
    .attr('text-anchor', 'middle').attr('fill', PALETTE.ink)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '12px')
    .text('% acumulado del valor adjudicado');
  // Overlay de hover sobre la línea Pareto
  const focus = g.append('g').style('display', 'none');
  focus.append('circle').attr('r', 5).attr('fill', PALETTE.accentLight)
    .attr('stroke', PALETTE.bg).attr('stroke-width', 1.5);

  const bisect = d3.bisector(d => d.pct_proveedor).left;
  const overlay = g.append('rect')
    .attr('width', innerW).attr('height', innerH)
    .attr('fill', 'transparent')
    .on('mouseover', () => focus.style('display', null))
    .on('mouseout', () => { focus.style('display', 'none'); hideTooltip(); })
    .on('mousemove', function (event) {
      const mx = d3.pointer(event, this)[0];
      const px = x.invert(mx);
      const i = bisect(raw, px, 1);
      const d = raw[i - 1] || raw[0];
      focus.attr('transform', `translate(${x(d.pct_proveedor)},${y(d.pct_acum)})`);
      showTooltip(`
        <strong>Rank #${d.rank}</strong><br>
        <span style="color:${PALETTE.inkMuted}">${fmt.pctRaw(d.pct_proveedor/100)} de proveedores</span>
        →
        <strong style="color:${PALETTE.accentDeep}">${fmt.pctRaw(d.pct_acum/100)} del valor</strong><br>
        <span style="color:${PALETTE.inkMuted}">Proveedor:</span> ${truncate(d.proveedor, 40)}<br>
        <span style="color:${PALETTE.inkMuted}">Adjudicado:</span> ${fmt.copCompact(d.valor)}
      `, event);
    });
}

/* ---------------------------------------------------------------------------
 * 10. GRÁFICA 8 — PACKED CIRCLES: Mundos de entidades
 * Datos: packed_circles_data.json → jerarquía {name, children/value}
 * --------------------------------------------------------------------------- */
async function renderPackedCircles(selector = '#grafica-packed-circles') {
  const dims = measureContainer(selector, 720);
  if (!dims) return;
  clearContainer(selector);

  const data = await d3.json(DATA_DIR + 'packed_circles_data.json');

  const size = Math.min(dims.width, dims.height);

  const svg = d3.select(selector).append('svg')
    .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
    .style('width', '100%').style('height', '100%')
    .style('background', 'transparent');

  const g = svg.append('g').attr('transform', `translate(${(dims.width - size) / 2},${(dims.height - size) / 2})`);

  const root = d3.hierarchy(data)
    .sum(d => d.value || 0)
    .sort((a, b) => b.value - a.value);

  const pack = d3.pack().size([size, size]).padding(3);
  pack(root);

  // Color por nivel: entidades (nivel 1) en azul, segmentos (nivel 2) en oro
  const colorByDepth = d => {
    if (d.depth === 0) return PALETTE.surface;
    if (d.depth === 1) return PALETTE.primaryLight;
    return PALETTE.accent;
  };

  const opacityByDepth = d => {
    if (d.depth === 0) return 0;
    if (d.depth === 1) return 0.22;
    return 0.85;
  };

  const node = g.selectAll('g.node')
    .data(root.descendants())
    .join('g').attr('class', 'node')
      .attr('transform', d => `translate(${d.x},${d.y})`);

  node.append('circle')
    .attr('r', d => d.r)
    .attr('fill', colorByDepth)
    .attr('fill-opacity', opacityByDepth)
    .attr('stroke', d => d.depth === 1 ? PALETTE.primary : PALETTE.accentLight)
    .attr('stroke-width', d => d.depth === 1 ? 1.2 : 0.4)
    .style('cursor', 'pointer')
    .on('mouseover', function (event, d) {
      if (d.depth === 0) return;
      d3.select(this).attr('stroke-width', 2.4);
      const topProvs = (d.data.top_proveedores || []).slice(0, 3)
        .map(p => `<li style="margin:2px 0;color:${PALETTE.ink}">${truncate(p.name,38)} · <em style="color:${PALETTE.primaryDeep}">${fmt.copCompact(p.value)}</em></li>`)
        .join('');
      const parentName = d.parent && d.parent.data.name && d.parent.depth > 0 ? d.parent.data.name : null;
      showTooltip(`
        ${parentName ? `<span style="color:${PALETTE.inkMuted};font-size:10px">${truncate(parentName, 36)}</span><br>` : ''}
        <strong style="color:${d.depth === 1 ? PALETTE.primaryDeep : PALETTE.accent}">${d.data.name}</strong><br>
        <span style="color:${PALETTE.inkMuted}">Valor:</span> ${fmt.copCompact(d.value)}<br>
        ${d.data.n_contratos != null ? `<span style="color:${PALETTE.inkMuted}">Contratos:</span> ${fmt.int(d.data.n_contratos)}<br>` : ''}
        ${topProvs ? `<hr style="border:none;border-top:1px solid ${PALETTE.surfaceAlt};margin:6px 0"><strong style="color:${PALETTE.inkMuted};font-size:10px">TOP PROVEEDORES</strong><ul style="padding:0;margin:4px 0 0;list-style:none">${topProvs}</ul>` : ''}
      `, event);
    })
    .on('mouseout', function (event, d) {
      d3.select(this).attr('stroke-width', d.depth === 1 ? 1.2 : 0.4);
      hideTooltip();
    });

  // Etiquetas EN UNA CAPA APARTE (encima de todos los círculos) — entidades nivel 1 grandes
  const labelLayer = g.append('g').attr('class', 'packed-labels').style('pointer-events', 'none');
  labelLayer.selectAll('text.entity-lbl')
    .data(root.descendants().filter(d => d.depth === 1 && d.r > 28))
    .join('text').attr('class', 'entity-lbl')
      .attr('transform', d => `translate(${d.x},${d.y})`)
      .attr('text-anchor', 'middle')
      .attr('dy', '0.35em')
      .attr('fill', PALETTE.ink)
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 3)
      .attr('paint-order', 'stroke fill')
      .style('font-family', 'system-ui, sans-serif')
      .style('font-size', d => Math.min(Math.max(d.r / 5.5, 10), 14) + 'px')
      .style('font-weight', '700')
      .each(function (d) {
        const t = d3.select(this);
        const words = d.data.name.split(/\s+/).slice(0, 3);
        words.forEach((w, i) => {
          t.append('tspan').attr('x', 0).attr('dy', i === 0 ? '0' : '1.1em').text(truncate(w, 14));
        });
      });
}

/* ---------------------------------------------------------------------------
 * 11. GRÁFICA 9 — BEESWARM: Anomalías por métrica de control
 * Datos: anomalias_detalle.csv + anomalias_resumen.json
 * --------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------
 * 12. ORQUESTADOR: render condicional según contenedores presentes
 * --------------------------------------------------------------------------- */
const RENDERERS = [
  { selector: '#grafica-sankey',          fn: renderSankey,        label: 'Sankey' },
  { selector: '#grafica-red',             fn: renderNetwork,       label: 'Grafo de red' },
  { selector: '#grafica-arc',             fn: renderArc,           label: 'Arc diagram' },
  { selector: '#grafica-slope',           fn: renderSlope,         label: 'Slope chart' },
  { selector: '#grafica-cartograma',      fn: renderCartograma,    label: 'Cartograma' },
  { selector: '#grafica-dot-density',     fn: renderDotDensity,    label: 'Dot density' },
  { selector: '#grafica-pareto',          fn: renderPareto,        label: 'Pareto' },
  { selector: '#grafica-packed-circles',  fn: renderPackedCircles, label: 'Packed circles' },
  { selector: '#grafica-anomalias',       fn: renderAnomalias,     label: 'Anomalías' }
];

async function renderAll() {
  for (const { selector, fn, label } of RENDERERS) {
    if (!document.querySelector(selector)) continue;
    try {
      console.log(`[SECOP] Renderizando ${label}…`);
      await fn(selector);
    } catch (err) {
      console.error(`[SECOP] Error en ${label}:`, err);
      d3.select(selector).append('div')
        .style('padding', '20px').style('color', PALETTE.negativeLight)
        .style('font-family', 'system-ui, sans-serif').style('font-size', '13px')
        .text(`No se pudo renderizar ${label}. Revisa la consola.`);
    }
  }
}

// Resize con debounce
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderAll, 250);
});

// Lanzamiento inicial
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', renderAll);
} else {
  renderAll();
}

// API pública para invocar renderizado individual desde la consola
function attachZoom(svg, contentGroup, opts = {}) {
  const { scaleExtent = [0.5, 8], onZoom = null } = opts;
  const zoomBehavior = d3.zoom()
    .scaleExtent(scaleExtent)
    .on('zoom', (event) => {
      contentGroup.attr('transform', event.transform);
      if (onZoom) onZoom(event);
    });
  svg.call(zoomBehavior);

  // Botón de reset (doble click)
  svg.on('dblclick.zoom', null);
  svg.on('dblclick', () => {
    svg.transition().duration(400).call(zoomBehavior.transform, d3.zoomIdentity);
  });

  // Cursor indicativo
  svg.style('cursor', 'grab');
  svg.on('mousedown.cursor', () => svg.style('cursor', 'grabbing'));
  svg.on('mouseup.cursor mouseleave.cursor', () => svg.style('cursor', 'grab'));

  return zoomBehavior;
}

async function renderSankey(selector = '#grafica-sankey') {
  clearContainer(selector);

  const data = await d3.json(DATA_DIR + 'sankey_data.json');

  // Ranking de entidades por valor adjudicado total
  const entityTotals = new Map();
  data.links.forEach(l => {
    const sid = typeof l.source === 'object' ? l.source.id : l.source;
    entityTotals.set(sid, (entityTotals.get(sid) || 0) + (l.value || 0));
  });
  const rankedEntities = [...entityTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
  const nameById = new Map(data.nodes.map(n => [n.id, n.name]));

  // Selector — solo entidades individuales, ordenadas por gasto
  createSelector(selector, {
    label: 'Entidad',
    options: rankedEntities.map(id => ({
      value: id,
      label: truncate(nameById.get(id) || id, 50)
    })),
    value: rankedEntities[0],
    onChange: draw
  });

  const dims = measureContainer(selector, 720);
  if (!dims) return;

  function draw(selection) {
    d3.select(selector).select('svg').remove();

    const linksFiltered = data.links.filter(l => {
      const sid = typeof l.source === 'object' ? l.source.id : l.source;
      return sid === selection;
    });
    const nodesSet = new Set([selection]);
    linksFiltered.forEach(l => {
      const tid = typeof l.target === 'object' ? l.target.id : l.target;
      nodesSet.add(tid);
    });

    const graph = {
      nodes: data.nodes.filter(n => nodesSet.has(n.id)).map(n => ({ ...n })),
      links: linksFiltered.map(l => ({
        ...l,
        source: typeof l.source === 'object' ? l.source.id : l.source,
        target: typeof l.target === 'object' ? l.target.id : l.target
      }))
    };
    if (!graph.nodes.length || !graph.links.length) return;

    const NARROW = dims.width < 720;
    const margin = NARROW
      ? { top: 30, right: 160, bottom: 30, left: 160 }
      : { top: 30, right: 240, bottom: 30, left: 240 };
    const innerW = dims.width - margin.left - margin.right;
    const innerH = dims.height - margin.top - margin.bottom;

    const svg = d3.select(selector).append('svg')
      .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
      .attr('preserveAspectRatio', 'xMidYMid meet')
      .style('width', '100%').style('height', '100%')
      .style('background', 'transparent');

    const zoomG = svg.append('g').attr('class', 'zoom-root');
    const g = zoomG.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const sankey = d3.sankey()
      .nodeId(d => d.id)
      .nodeAlign(d3.sankeyJustify)
      .nodeWidth(16)
      .nodePadding(NARROW ? 8 : 14)
      .extent([[0, 0], [innerW, innerH]]);
    sankey(graph);

    const nodeColor = d => d.type === 'entidad' ? PALETTE.primary : PALETTE.accent;

    const linkPaths = g.append('g')
      .attr('fill', 'none')
      .selectAll('path')
      .data(graph.links)
      .join('path')
        .attr('d', d3.sankeyLinkHorizontal())
        .attr('stroke', d => d.target.name === 'Otros proveedores' ? PALETTE.inkSubtle : PALETTE.primaryLight)
        .attr('stroke-width', d => Math.max(1, d.width))
        .attr('stroke-opacity', 0.35)
        .style('mix-blend-mode', 'multiply')
        .style('cursor', 'pointer');

    linkPaths
      .on('mouseover', function (event, d) {
        linkPaths.attr('stroke-opacity', 0.08);
        d3.select(this).attr('stroke-opacity', 0.9);
        showTooltip(`
          <strong style="color:${PALETTE.primaryDeep}">${d.source.name}</strong>
          <span style="color:${PALETTE.inkMuted}">→</span>
          <strong style="color:${PALETTE.accentDeep}">${d.target.name}</strong><br>
          <span style="color:${PALETTE.inkMuted}">Valor:</span> ${fmt.copCompact(d.value)}<br>
          <span style="color:${PALETTE.inkMuted}">Contratos:</span> ${fmt.int(d.n_contratos || 0)}
        `, event);
      })
      .on('mousemove', (event) => tooltip
        .style('left', (event.pageX + 14) + 'px')
        .style('top', (event.pageY - 10) + 'px'))
      .on('mouseout', () => {
        linkPaths.attr('stroke-opacity', 0.35);
        hideTooltip();
      });

    const node = g.append('g').selectAll('g').data(graph.nodes).join('g');
    node.append('rect')
      .attr('x', d => d.x0).attr('y', d => d.y0)
      .attr('height', d => Math.max(2, d.y1 - d.y0))
      .attr('width', d => d.x1 - d.x0)
      .attr('fill', nodeColor)
      .attr('stroke', PALETTE.bg).attr('stroke-width', 0.5);

    // Etiquetas FUERA de los flujos: izquierda → a la izquierda del nodo, derecha → a la derecha
    const labelData = graph.nodes.map(n => {
      const isLeft = n.x0 < innerW / 2;
      return {
        node: n,
        x:       isLeft ? n.x0 - 10 : n.x1 + 10,
        anchorX: isLeft ? n.x0       : n.x1,
        anchor:  isLeft ? 'end'      : 'start',
        targetY: (n.y0 + n.y1) / 2,
        y:       (n.y0 + n.y1) / 2,
        side:    isLeft ? 'L' : 'R'
      };
    });

    ['L', 'R'].forEach(side => {
      const subset = labelData.filter(l => l.side === side);
      subset.sort((a, b) => a.targetY - b.targetY);
      const LABEL_H = 13;
      for (let iter = 0; iter < 50; iter++) {
        let moved = false;
        for (let i = 1; i < subset.length; i++) {
          const overlap = (subset[i - 1].y + LABEL_H) - subset[i].y;
          if (overlap > 0) {
            subset[i - 1].y -= overlap / 2;
            subset[i].y += overlap / 2;
            moved = true;
          }
        }
        if (!moved) break;
      }
    });

    g.append('g').selectAll('polyline.conn')
      .data(labelData.filter(l => Math.abs(l.y - l.targetY) > 1.5))
      .join('polyline').attr('class', 'conn')
        .attr('points', d => `${d.anchorX},${d.targetY} ${d.x},${d.targetY} ${d.x},${d.y}`)
        .attr('fill', 'none')
        .attr('stroke', PALETTE.inkSubtle).attr('stroke-width', 0.5)
        .attr('stroke-opacity', 0.55);

    g.append('g').selectAll('text.lbl')
      .data(labelData)
      .join('text').attr('class', 'lbl')
        .attr('x', d => d.x).attr('y', d => d.y)
        .attr('dy', '0.35em')
        .attr('text-anchor', d => d.anchor)
        .attr('fill', PALETTE.ink)
        .style('font-family', 'system-ui, sans-serif')
        .style('font-size', NARROW ? '9.5px' : '10.5px')
        .style('pointer-events', 'none')
        .text(d => truncate(d.node.name, NARROW ? 18 : 28));

    svg.append('text')
      .attr('x', margin.left + 20).attr('y', 18)
      .attr('fill', PALETTE.accent)
      .style('font-family', 'system-ui, sans-serif')
      .style('font-size', '10px').style('font-weight', '600').style('letter-spacing', '0.1em')
      .text('ENTIDAD');
    svg.append('text')
      .attr('x', margin.left + innerW - 20).attr('y', 18)
      .attr('text-anchor', 'end')
      .attr('fill', PALETTE.accent)
      .style('font-family', 'system-ui, sans-serif')
      .style('font-size', '10px').style('font-weight', '600').style('letter-spacing', '0.1em')
      .text('PROVEEDORES');

    attachZoom(svg, zoomG);
  }

  draw(rankedEntities[0]);
}

async function renderCartograma(selector = '#grafica-cartograma') {
  const dims = measureContainer(selector, 720);
  if (!dims) return;
  clearContainer(selector);

  let geo, raw;
  try {
    [geo, raw] = await Promise.all([
      d3.json(DATA_DIR + 'cartograma_geo.json'),
      d3.csv(DATA_DIR + 'cartograma_data.csv', d => ({
        departamento_norm: d.departamento_norm,
        departamento:      d.departamento || d.departamento_norm,
        cod_dane:          d.cod_dane,
        valor_total:       +d.valor_total,
        n_contratos:       +d.n_contratos,
        n_entidades:       +d.n_entidades,
        n_proveedores:     +d.n_proveedores,
        poblacion:         +d.poblacion_total,
        valor_per_capita:  +d.valor_per_capita
      }))
    ]);
  } catch (e) {
    d3.select(selector).append('div')
      .style('padding', '40px').style('color', PALETTE.inkMuted)
      .style('font-family', 'system-ui, sans-serif')
      .text('No se pudieron cargar los datos del cartograma. Verifica que cartograma_geo.json y cartograma_data.csv estén en ' + DATA_DIR);
    return;
  }

  const svg = d3.select(selector).append('svg')
    .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
    .style('width', '100%').style('height', '100%')
    .style('background', 'transparent');

  const zoomG = svg.append('g').attr('class', 'zoom-root');

  // Proyección sobre Colombia
  const projection = d3.geoMercator().fitSize([dims.width, dims.height], geo);
  const path = d3.geoPath(projection);

  // Silueta de fondo
  zoomG.append('g').selectAll('path.dept-bg')
    .data(geo.features)
    .join('path').attr('class', 'dept-bg')
      .attr('d', path)
      .attr('fill', '#e6dfd0')
      .attr('stroke', '#cfc7b3')
      .attr('stroke-width', 0.5)
      .attr('opacity', 0.7);

  // Map de datos por código DANE (2 dígitos)
  const dataMap = new Map();
  raw.forEach(d => {
    if (d.cod_dane && d.valor_total > 0) {
      const code = String(d.cod_dane).padStart(2, '0');
      dataMap.set(code, d);
    }
  });

  // Construir nodos con posición inicial = centroide del departamento
  const nodes = [];
  geo.features.forEach(f => {
    // Detectar código DANE en las propiedades (puede tener varios nombres)
    const props = f.properties || {};
    const code = String(props.DPTO || props.dpto || props.cod_dane || props.DEPTO || '').padStart(2, '0');
    const data = dataMap.get(code);
    if (data) {
      const [cx, cy] = path.centroid(f);
      if (!isNaN(cx) && !isNaN(cy)) {
        nodes.push({
          ...data,
          x: cx, y: cy,
          x0: cx, y0: cy
        });
      }
    }
  });

  // Si el match por código falló, intentar por nombre normalizado
  if (nodes.length < 5) {
    const normalize = s => (s || '').toString()
      .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const byName = new Map(raw.map(d => [normalize(d.departamento_norm), d]));
    nodes.length = 0;
    geo.features.forEach(f => {
      const props = f.properties || {};
      const name = normalize(props.NOMBRE_DPT || props.dpto || props.DEPARTAMEN || props.NOMBRE_DEP || '');
      const data = byName.get(name);
      if (data) {
        const [cx, cy] = path.centroid(f);
        if (!isNaN(cx) && !isNaN(cy)) {
          nodes.push({ ...data, x: cx, y: cy, x0: cx, y0: cy });
        }
      }
    });
  }

  // Escalas
  const maxVal = d3.max(nodes, d => d.valor_total) || 1;
  const r = d3.scaleSqrt().domain([0, maxVal]).range([4, Math.min(dims.width, dims.height) * 0.08]);

  const pcExt = d3.extent(nodes.filter(d => d.valor_per_capita > 0), d => d.valor_per_capita);
  const colorPC = d3.scaleSequentialLog()
    .domain(pcExt[0] && pcExt[1] ? pcExt : [1, 10])
    .interpolator(t => d3.interpolateRgbBasis(
      [PALETTE.primaryDeep, PALETTE.primary, PALETTE.accent, PALETTE.negativeLight, PALETTE.negative]
    )(t));

  // Simulación: empuja burbujas hacia su centroide pero sin solapamiento
  const sim = d3.forceSimulation(nodes)
    .force('x', d3.forceX(d => d.x0).strength(0.4))
    .force('y', d3.forceY(d => d.y0).strength(0.4))
    .force('collide', d3.forceCollide(d => r(d.valor_total) + 1).strength(1).iterations(3))
    .stop();
  for (let i = 0; i < 200; i++) sim.tick();

  // Burbujas
  const bubbleG = zoomG.append('g');
  bubbleG.selectAll('circle.bubble')
    .data(nodes)
    .join('circle').attr('class', 'bubble')
      .attr('cx', d => d.x).attr('cy', d => d.y)
      .attr('r', d => r(d.valor_total))
      .attr('fill', d => d.valor_per_capita > 0 ? colorPC(d.valor_per_capita) : PALETTE.surfaceAlt)
      .attr('stroke', PALETTE.bg).attr('stroke-width', 1.5)
      .attr('opacity', 0.92)
      .style('cursor', 'pointer')
      .on('mouseover', function (event, d) {
        d3.select(this).attr('stroke', PALETTE.accentLight).attr('stroke-width', 2.5);
        showTooltip(`
          <strong style="color:${PALETTE.accentDeep}">${d.departamento}</strong><br>
          <span style="color:${PALETTE.inkMuted}">Valor total:</span> ${fmt.copCompact(d.valor_total)}<br>
          <span style="color:${PALETTE.inkMuted}">Per cápita:</span> <strong>${fmt.cop(d.valor_per_capita)}</strong><br>
          <span style="color:${PALETTE.inkMuted}">Población:</span> ${fmt.int(d.poblacion)}<br>
          <span style="color:${PALETTE.inkMuted}">Contratos:</span> ${fmt.int(d.n_contratos)}<br>
          <span style="color:${PALETTE.inkMuted}">Entidades:</span> ${d.n_entidades} ·
          <span style="color:${PALETTE.inkMuted}">Proveedores:</span> ${d.n_proveedores}
        `, event);
      })
      .on('mousemove', (event) => tooltip
        .style('left', (event.pageX + 14) + 'px')
        .style('top', (event.pageY - 10) + 'px'))
      .on('mouseout', function () {
        d3.select(this).attr('stroke', PALETTE.bg).attr('stroke-width', 1.5);
        hideTooltip();
      });

  // Etiquetas para las 8 burbujas más grandes
  bubbleG.selectAll('text.lbl')
    .data(nodes.slice().sort((a, b) => b.valor_total - a.valor_total).slice(0, 8))
    .join('text').attr('class', 'lbl')
      .attr('x', d => d.x).attr('y', d => d.y)
      .attr('dy', '0.35em').attr('text-anchor', 'middle')
      .attr('fill', PALETTE.ink)
      .style('font-family', 'system-ui, sans-serif')
      .style('font-size', d => Math.max(9, Math.min(13, r(d.valor_total) / 3)) + 'px')
      .style('font-weight', '600')
      .style('pointer-events', 'none')
      .style('text-shadow', `0 1px 3px ${PALETTE.bg}`)
      .text(d => r(d.valor_total) > 22 ? d.departamento : '');

  // Leyendas
  const legendG = svg.append('g').attr('transform', `translate(20, ${dims.height - 90})`);

  // Tamaño
  legendG.append('text')
    .attr('y', 0).attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
    .style('letter-spacing', '0.05em')
    .text('TAMAÑO = VALOR TOTAL ADJUDICADO');

  // Color
  legendG.append('text')
    .attr('y', 20).attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
    .style('letter-spacing', '0.05em')
    .text('COLOR = GASTO PER CÁPITA');

  const grad = svg.append('defs').append('linearGradient').attr('id', 'cart-grad-pc')
    .attr('x1', '0%').attr('x2', '100%');
  [0, 0.25, 0.5, 0.75, 1].forEach(t => {
    grad.append('stop').attr('offset', `${t * 100}%`).attr('stop-color', colorPC.interpolator()(t));
  });
  legendG.append('rect').attr('x', 0).attr('y', 28).attr('width', 180).attr('height', 8)
    .attr('fill', 'url(#cart-grad-pc)');
  legendG.append('text').attr('x', 0).attr('y', 50)
    .attr('fill', PALETTE.inkSubtle).style('font-size', '9px')
    .style('font-family', 'system-ui, sans-serif')
    .text(fmt.copCompact(pcExt[0] || 0));
  legendG.append('text').attr('x', 180).attr('y', 50).attr('text-anchor', 'end')
    .attr('fill', PALETTE.inkSubtle).style('font-size', '9px')
    .style('font-family', 'system-ui, sans-serif')
    .text(fmt.copCompact(pcExt[1] || 0));

  // Zoom
  attachZoom(svg, zoomG);
}

async function renderArc(selector = '#grafica-arc') {
  const dims = measureContainer(selector, 600);
  if (!dims) return;
  clearContainer(selector);

  const data = await d3.json(DATA_DIR + 'arc_data.json');
  if (!data || !data.entities || !data.arcs) return;

  // Estructura: entities[{id, name, x_index, total, n_contratos}], arcs[{source, target, weight, valor, providers}]
  // source/target son IDs de entidades

  // Ordenar entities por total (descendente)
  const entities = data.entities.slice().sort((a, b) => (b.total || 0) - (a.total || 0));
  // Ordenar arcos por número de proveedores compartidos (asc → los más gruesos arriba)
  const arcs = data.arcs.slice().sort((a, b) =>
    ((a.providers || []).length) - ((b.providers || []).length));

  const idx = new Map(entities.map((n, i) => [n.id, i]));

  const NARROW = dims.width < 720;
  const margin = NARROW
    ? { top: 30, right: 20, bottom: 180, left: 20 }
    : { top: 30, right: 30, bottom: 220, left: 30 };
  const innerW = dims.width - margin.left - margin.right;
  const innerH = dims.height - margin.top - margin.bottom;

  const svg = d3.select(selector).append('svg')
    .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
    .style('width', '100%').style('height', '100%')
    .style('background', 'transparent');

  const zoomG = svg.append('g').attr('class', 'zoom-root');
  const g = zoomG.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

  // X: distribución uniforme en todo el ancho
  const x = d3.scalePoint().domain(entities.map(n => n.id)).range([0, innerW]).padding(0.5);

  // Color por degree (cuántos arcos toca cada entidad)
  const degree = new Map();
  arcs.forEach(a => {
    degree.set(a.source, (degree.get(a.source) || 0) + 1);
    degree.set(a.target, (degree.get(a.target) || 0) + 1);
  });
  const maxDeg = d3.max(Array.from(degree.values())) || 1;
  const colorByDeg = d3.scaleSequential(d3.interpolateRgbBasis(
    [PALETTE.primary, PALETTE.accent, PALETTE.negative]
  )).domain([0, maxDeg]);

  // Escala de grosor: proporcional al nº de proveedores compartidos (cumple la promesa visual)
  const provExt = d3.extent(arcs, d => (d.providers || []).length);
  const strokeW = d3.scaleSqrt()
    .domain([0, provExt[1] || 1])
    .range([0.6, NARROW ? 7 : 13]);

  const baselineY = innerH;
  const maxArcHeight = baselineY - 10;

  // Arcos
  const arcPaths = g.append('g').attr('fill', 'none').selectAll('path.arc')
    .data(arcs)
    .join('path').attr('class', 'arc')
      .attr('d', d => {
        const x1 = x(d.source), x2 = x(d.target);
        if (x1 == null || x2 == null) return null;
        const dx = Math.abs(x2 - x1);
        const ry = Math.min(maxArcHeight, dx / 1.4);
        const rx = dx / 2;
        const start = Math.min(x1, x2);
        const end = Math.max(x1, x2);
        return `M${start},${baselineY} A${rx},${ry} 0 0,1 ${end},${baselineY}`;
      })
      .attr('stroke', d => colorByDeg((degree.get(d.source) + degree.get(d.target)) / 2))
      .attr('stroke-width', d => strokeW((d.providers || []).length))
      .attr('stroke-opacity', 0.4)
      .style('cursor', 'pointer');

  arcPaths
    .on('mouseover', function (event, d) {
      arcPaths.attr('stroke-opacity', 0.05);
      d3.select(this).attr('stroke-opacity', 0.95);
      const s = entities[idx.get(d.source)]?.name || d.source;
      const t = entities[idx.get(d.target)]?.name || d.target;
      const provCount = (d.providers || []).length;
      showTooltip(`
        <strong>${truncate(s, 40)}</strong>
        <span style="color:${PALETTE.inkMuted}">↔</span>
        <strong>${truncate(t, 40)}</strong><br>
        <span style="color:${PALETTE.inkMuted}">Proveedores compartidos:</span> ${fmt.int(provCount)}<br>
        <span style="color:${PALETTE.inkMuted}">Valor agregado:</span> ${fmt.copCompact(d.valor || 0)}
      `, event);
    })
    .on('mousemove', (event) => tooltip
      .style('left', (event.pageX + 14) + 'px')
      .style('top', (event.pageY - 10) + 'px'))
    .on('mouseout', function () {
      arcPaths.attr('stroke-opacity', 0.4);
      hideTooltip();
    });

  // Nodos
  const nodeR = NARROW ? 4 : 5;
  g.append('g').selectAll('circle.node')
    .data(entities)
    .join('circle').attr('class', 'node')
      .attr('cx', d => x(d.id)).attr('cy', baselineY)
      .attr('r', nodeR)
      .attr('fill', d => colorByDeg(degree.get(d.id) || 0))
      .attr('stroke', PALETTE.bg).attr('stroke-width', 1.5);

  // Etiquetas
  g.append('g').selectAll('text.node-lbl')
    .data(entities)
    .join('text').attr('class', 'node-lbl')
      .attr('transform', d => `translate(${x(d.id)},${baselineY + 10}) rotate(55)`)
      .attr('text-anchor', 'start')
      .attr('fill', PALETTE.ink)
      .style('font-family', 'system-ui, sans-serif')
      .style('font-size', NARROW ? '8.5px' : '10px')
      .text(d => truncate(d.name, NARROW ? 22 : 38));

  attachZoom(svg, zoomG);
}

async function renderAnomalias(selector = '#grafica-anomalias') {
  clearContainer(selector);

  // Definiciones de las 4 dimensiones de contratación atípica (±2σ vs media por modalidad)
  const ANOMALY_DEFS = {
    'Desviación de precio vs base':
      'Contratos cuyo valor adjudicado se aleja más de 2σ del precio base oficial estimado en su modalidad. Detecta sobrecostos o adjudicaciones inusualmente bajas.',
    'Tasa de competencia atípica':
      'Procesos donde el número de oferentes se aparta >2σ de la media de su modalidad. Pocos competidores (riesgo de captura) o concurrencia inusualmente alta.',
    'Duración de tramitación atípica':
      'Contratos cuyo tiempo entre publicación y adjudicación se desvía >2σ del promedio de su modalidad. Procesos súbitos o anómalamente lentos.',
    'Gasto per cápita atípico':
      'Adjudicaciones cuyo valor por habitante del departamento contratante supera ±2σ vs otros procesos de la misma modalidad.'
  };

  const loader = d3.select(selector).append('div')
    .style('padding', '40px').style('color', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '13px')
    .text('Procesando contratos atípicos…');

  let raw, resumen;
  try {
    [raw, resumen] = await Promise.all([
      d3.csv(DATA_DIR + 'anomalias_detalle.csv', d => ({
        id:           d['ID del Proceso'],
        entidad:      d['Entidad'],
        proveedor:    d['Nombre del Proveedor Adjudicado'],
        departamento: d['departamento_norm'],
        modalidad:    d['Modalidad de Contratacion'],
        valor:        +d['Valor Total Adjudicacion'],
        valor_metrica:+d['valor_metrica'],
        alerta:       d['alerta'],
        direccion:    d['direccion']
      })),
      d3.json(DATA_DIR + 'anomalias_resumen.json')
    ]);
  } catch (e) {
    loader.text('No hay datos de anomalías disponibles.');
    return;
  }
  loader.remove();

  raw = raw.filter(d => d.valor > 0 && d.alerta);
  const alertasUnicas = Array.from(new Set(raw.map(d => d.alerta)));

  // Filtro por tipo atípico
  createSelector(selector, {
    label: 'Tipo atípico',
    options: [
      { value: 'all', label: `Todas (${alertasUnicas.length} variantes)` },
      ...alertasUnicas.map(a => ({ value: a, label: a }))
    ],
    value: 'all',
    onChange: draw
  });

  const dims = measureContainer(selector, 620);
  if (!dims) return;

  function draw(filtro) {
    d3.select(selector).select('svg').remove();

    const dataFiltrada = filtro === 'all' ? raw : raw.filter(d => d.alerta === filtro);
    if (!dataFiltrada.length) return;
    const alertas = filtro === 'all' ? alertasUnicas : [filtro];

    // Muestreo estratificado (top 10 por valor de cada grupo + muestra aleatoria)
    const MAX_POINTS = filtro === 'all' ? 2500 : 1800;
    const grupos = d3.group(dataFiltrada, d => d.alerta + '|' + d.direccion);
    let muestra = [];
    for (const [, items] of grupos) {
      const cuota = Math.max(20, Math.round(MAX_POINTS * items.length / dataFiltrada.length));
      const sorted = items.slice().sort((a, b) => b.valor - a.valor);
      const top = sorted.slice(0, Math.min(10, sorted.length));
      const rest = sorted.slice(10);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      muestra = muestra.concat(top, rest.slice(0, Math.max(0, cuota - top.length)));
    }

    const margin = { top: 60, right: 30, bottom: 70, left: 260 };
    const innerW = dims.width - margin.left - margin.right;
    const innerH = dims.height - margin.top - margin.bottom;

    const svg = d3.select(selector).append('svg')
      .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
      .style('width', '100%').style('height', '100%')
      .style('background', 'transparent');

    const zoomG = svg.append('g').attr('class', 'zoom-root');
    const g = zoomG.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const y = d3.scaleBand().domain(alertas).range([0, innerH]).padding(0.25);
    const xExt = d3.extent(muestra, d => d.valor);
    // Pad x-range para que la simulación de fuerzas nunca empuje puntos sobre los labels
    const x = d3.scaleLog().domain([Math.max(1, xExt[0]), xExt[1]]).range([18, innerW - 6]);
    const colorByDir = d => d.direccion === 'alto' ? PALETTE.negative : PALETTE.primary;

    // Carriles + etiquetas Y + icono ⓘ con definición
    alertas.forEach(alerta => {
      const yc = y(alerta) + y.bandwidth() / 2;
      const total = raw.filter(d => d.alerta === alerta).length;
      g.append('line')
        .attr('x1', 0).attr('x2', innerW).attr('y1', yc).attr('y2', yc)
        .attr('stroke', PALETTE.surfaceAlt).attr('stroke-width', 0.5);

      const labelGroup = g.append('g').attr('transform', `translate(-10,${yc})`);
      labelGroup.append('text')
        .attr('text-anchor', 'end').attr('y', -2)
        .attr('fill', PALETTE.ink)
        .style('font-family', 'system-ui, sans-serif').style('font-size', '11.5px').style('font-weight', '600')
        .text(alerta);
      labelGroup.append('text')
        .attr('text-anchor', 'end').attr('y', 12)
        .attr('fill', PALETTE.inkMuted)
        .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
        .text(`${fmt.int(total)} contratos atípicos`);

      // Icono ⓘ con tooltip — anclado al extremo izquierdo del contenedor (fuera del área de datos)
      const defText = ANOMALY_DEFS[alerta];
      if (defText) {
        const infoX = -margin.left + 16;
        const infoGroup = g.append('g')
          .attr('transform', `translate(${infoX},${yc})`)
          .style('cursor', 'help');
        infoGroup.append('circle')
          .attr('r', 8.5).attr('fill', PALETTE.primary)
          .attr('stroke', PALETTE.bg).attr('stroke-width', 1.5);
        infoGroup.append('text')
          .attr('text-anchor', 'middle').attr('dy', '0.36em')
          .attr('fill', '#ffffff')
          .style('font-family', 'system-ui, sans-serif')
          .style('font-size', '11px').style('font-weight', '700')
          .style('pointer-events', 'none')
          .text('i');
        infoGroup
          .on('mouseover', (event) => showTooltip(`
            <strong style="color:${PALETTE.primaryDeep}">${alerta}</strong><br>
            <span style="color:${PALETTE.ink}">${defText}</span>
          `, event))
          .on('mousemove', (event) => tooltip
            .style('left', (event.pageX + 14) + 'px')
            .style('top', (event.pageY - 10) + 'px'))
          .on('mouseout', hideTooltip);
      }
    });

    // SIMULACIÓN DE ENJAMBRE — usa forceY (no fy fijo) + clamp por carril
    const COLLIDE_R = 3.6;
    const points = muestra.map(d => ({
      ...d,
      targetY: y(d.alerta) + y.bandwidth() / 2,
      x: x(Math.max(1, d.valor)),
      y: y(d.alerta) + y.bandwidth() / 2 + (Math.random() - 0.5) * y.bandwidth() * 0.5
    }));
    const halfBand = y.bandwidth() / 2 - COLLIDE_R;

    const sim = d3.forceSimulation(points)
      .force('x', d3.forceX(d => x(Math.max(1, d.valor))).strength(0.55))
      .force('y', d3.forceY(d => d.targetY).strength(0.12))
      .force('collide', d3.forceCollide(COLLIDE_R).strength(1).iterations(2))
      .stop();

    for (let i = 0; i < 220; i++) {
      sim.tick();
      points.forEach(p => {
        if (p.y < p.targetY - halfBand) p.y = p.targetY - halfBand;
        else if (p.y > p.targetY + halfBand) p.y = p.targetY + halfBand;
      });
    }

    g.append('g').selectAll('circle.pt')
      .data(points)
      .join('circle').attr('class', 'pt')
        .attr('cx', d => d.x).attr('cy', d => d.y)
        .attr('r', 2.8).attr('fill', colorByDir).attr('opacity', 0.72)
        .style('cursor', 'pointer')
        .on('mouseover', function (event, d) {
          d3.select(this).attr('r', 6).attr('opacity', 1);
          showTooltip(`
            <strong style="color:${colorByDir(d)}">${d.alerta}</strong>
            <span style="color:${PALETTE.inkMuted}"> — ${d.direccion}</span><br>
            <span style="color:${PALETTE.inkMuted}">Entidad:</span> ${truncate(d.entidad, 38)}<br>
            <span style="color:${PALETTE.inkMuted}">Proveedor:</span> ${truncate(d.proveedor, 38)}<br>
            <span style="color:${PALETTE.inkMuted}">Departamento:</span> ${d.departamento}<br>
            <span style="color:${PALETTE.inkMuted}">Modalidad:</span> ${d.modalidad}<br>
            <span style="color:${PALETTE.inkMuted}">Valor:</span> <strong>${fmt.copCompact(d.valor)}</strong>
          `, event);
        })
        .on('mousemove', (event) => tooltip
          .style('left', (event.pageX + 14) + 'px')
          .style('top', (event.pageY - 10) + 'px'))
        .on('mouseout', function () {
          d3.select(this).attr('r', 2.8).attr('opacity', 0.72);
          hideTooltip();
        });

    // Ticks adaptativos: per cápita tiene rango muy ancho y satura el eje
    const isPerCapita = /per\s*c[áa]pita/i.test(filtro);
    const baseTickCount = Math.max(3, Math.floor(innerW / 130));
    const tickCount = isPerCapita ? Math.max(3, Math.floor(innerW / 180)) : baseTickCount;

    g.append('g').attr('transform', `translate(0,${innerH})`)
      .call(d3.axisBottom(x).ticks(tickCount, '~s').tickFormat(fmt.copCompact))
      .call(s => s.selectAll('text, line, path').attr('stroke', PALETTE.inkMuted).attr('fill', PALETTE.inkMuted))
      .call(s => s.selectAll('text').style('font-size', '10.5px'));

    g.append('text').attr('x', innerW / 2).attr('y', innerH + 42)
      .attr('text-anchor', 'middle').attr('fill', PALETTE.ink)
      .style('font-family', 'system-ui, sans-serif').style('font-size', '11px')
      .text('Valor adjudicado (escala log)');

    if (muestra.length < dataFiltrada.length) {
      svg.append('text')
        .attr('x', dims.width - 12).attr('y', 18).attr('text-anchor', 'end')
        .attr('fill', PALETTE.inkSubtle)
        .style('font-family', 'system-ui, sans-serif').style('font-size', '9.5px')
        .text(`Muestra: ${fmt.int(muestra.length)} de ${fmt.int(dataFiltrada.length)}`);
    }

    // Leyenda
    const lx = innerW - 280, ly = -30;
    g.append('circle').attr('cx', lx).attr('cy', ly).attr('r', 5).attr('fill', PALETTE.negative);
    g.append('text').attr('x', lx + 10).attr('y', ly).attr('dy', '0.35em')
      .attr('fill', PALETTE.ink).style('font-family', 'system-ui, sans-serif').style('font-size', '11px')
      .text('Alza (>μ+2σ)');
    g.append('circle').attr('cx', lx + 130).attr('cy', ly).attr('r', 5).attr('fill', PALETTE.accent);
    g.append('text').attr('x', lx + 140).attr('y', ly).attr('dy', '0.35em')
      .attr('fill', PALETTE.ink).style('font-family', 'system-ui, sans-serif').style('font-size', '11px')
      .text('Baja (<μ−2σ)');

    attachZoom(svg, zoomG);
  }

  draw('all');
}

async function renderSlope(selector = '#grafica-slope') {
  const dims = measureContainer(selector, 620);
  if (!dims) return;
  clearContainer(selector);

  const raw = (await d3.csv(DATA_DIR + 'slope_data.csv', d => ({
    segmento: d.segmento,
    valor_p1: +d.valor_p1,
    valor_p2: +d.valor_p2,
    delta_pct: +d.delta_pct,
    periodo_1: d.periodo_1,
    periodo_2: d.periodo_2
  }))).filter(d => !/sin clasificar/i.test(d.segmento));

  if (!raw.length) return;
  const p1Label = raw[0].periodo_1, p2Label = raw[0].periodo_2;

  const NARROW = dims.width < 720;
  const margin = NARROW
    ? { top: 56, right: 180, bottom: 40, left: 180 }
    : { top: 56, right: 320, bottom: 40, left: 320 };
  const innerW = dims.width - margin.left - margin.right;
  const innerH = dims.height - margin.top - margin.bottom;

  const svg = d3.select(selector).append('svg')
    .attr('viewBox', `0 0 ${dims.width} ${dims.height}`)
    .style('width', '100%').style('height', '100%')
    .style('background', 'transparent');

  const zoomG = svg.append('g').attr('class', 'zoom-root');
  const g = zoomG.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

  const maxVal = d3.max(raw, d => Math.max(d.valor_p1, d.valor_p2));
  const y = d3.scaleLinear().domain([0, maxVal]).range([innerH, 0]).nice();

  svg.append('text')
    .attr('x', margin.left).attr('y', 32).attr('text-anchor', 'middle')
    .attr('fill', PALETTE.accent)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '14px')
    .style('font-weight', '600').style('letter-spacing', '0.08em')
    .text(p1Label);
  svg.append('text')
    .attr('x', margin.left + innerW).attr('y', 32).attr('text-anchor', 'middle')
    .attr('fill', PALETTE.accent)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '14px')
    .style('font-weight', '600').style('letter-spacing', '0.08em')
    .text(p2Label);

  g.append('line').attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', innerH)
    .attr('stroke', PALETTE.inkSubtle).attr('stroke-width', 0.5);
  g.append('line').attr('x1', innerW).attr('x2', innerW).attr('y1', 0).attr('y2', innerH)
    .attr('stroke', PALETTE.inkSubtle).attr('stroke-width', 0.5);

  const lines = g.append('g').selectAll('line.slope')
    .data(raw)
    .join('line').attr('class', 'slope')
      .attr('x1', 0).attr('x2', innerW)
      .attr('y1', d => y(d.valor_p1)).attr('y2', d => y(d.valor_p2))
      .attr('stroke', d => d.delta_pct >= 0 ? PALETTE.positive : PALETTE.negative)
      .attr('stroke-width', 2).attr('stroke-opacity', 0.7)
      .style('cursor', 'pointer');

  const dotsLeft = g.append('g').selectAll('circle.dot-l')
    .data(raw).join('circle').attr('class', 'dot-l')
      .attr('cx', 0).attr('cy', d => y(d.valor_p1)).attr('r', 4)
      .attr('fill', d => d.delta_pct >= 0 ? PALETTE.positive : PALETTE.negative);
  const dotsRight = g.append('g').selectAll('circle.dot-r')
    .data(raw).join('circle').attr('class', 'dot-r')
      .attr('cx', innerW).attr('cy', d => y(d.valor_p2)).attr('r', 4)
      .attr('fill', d => d.delta_pct >= 0 ? PALETTE.positive : PALETTE.negative);

  const LABEL_HEIGHT = 30;
  const LABEL_RADIUS = LABEL_HEIGHT / 2;

  function dodgeLabels(side) {
    const nodes = raw.map((d, i) => ({
      idx: i, segmento: d.segmento, valor_p1: d.valor_p1, valor_p2: d.valor_p2,
      delta_pct: d.delta_pct,
      targetY: side === 'L' ? y(d.valor_p1) : y(d.valor_p2), y: 0
    }));
    const sorted = nodes.slice().sort((a, b) => a.targetY - b.targetY);
    const usableH = innerH - 2 * LABEL_RADIUS;
    const step = Math.min(LABEL_HEIGHT * 1.05, usableH / Math.max(sorted.length - 1, 1));
    const totalH = step * (sorted.length - 1);
    const meanTarget = d3.mean(sorted, n => n.targetY);
    let startY = meanTarget - totalH / 2;
    startY = Math.max(LABEL_RADIUS, Math.min(innerH - LABEL_RADIUS - totalH, startY));
    sorted.forEach((n, i) => { n.y = startY + i * step; });
    return nodes;
  }

  const labelsL = dodgeLabels('L');
  const labelsR = dodgeLabels('R');

  g.append('g').selectAll('line.conn-l')
    .data(labelsL).join('line').attr('class', 'conn-l')
      .attr('x1', 0).attr('x2', -10)
      .attr('y1', d => d.targetY).attr('y2', d => d.y)
      .attr('stroke', PALETTE.inkSubtle).attr('stroke-width', 0.6).attr('stroke-opacity', 0.5);
  g.append('g').selectAll('line.conn-r')
    .data(labelsR).join('line').attr('class', 'conn-r')
      .attr('x1', innerW).attr('x2', innerW + 10)
      .attr('y1', d => d.targetY).attr('y2', d => d.y)
      .attr('stroke', PALETTE.inkSubtle).attr('stroke-width', 0.6).attr('stroke-opacity', 0.5);

  const NAME_TRUNC = NARROW ? 22 : 38;

  const labL = g.append('g').selectAll('g.lab-l')
    .data(labelsL).join('g').attr('class', 'lab-l')
      .attr('transform', d => `translate(-14,${d.y})`);
  labL.append('text').attr('dy', '-0.15em').attr('text-anchor', 'end')
    .attr('fill', PALETTE.ink)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '11px')
    .text(d => truncate(d.segmento, NAME_TRUNC));
  labL.append('text').attr('dy', '1.0em').attr('text-anchor', 'end')
    .attr('fill', PALETTE.inkMuted)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
    .text(d => fmt.copCompact(d.valor_p1));

  const labR = g.append('g').selectAll('g.lab-r')
    .data(labelsR).join('g').attr('class', 'lab-r')
      .attr('transform', d => `translate(${innerW + 14},${d.y})`);
  labR.append('text').attr('dy', '-0.15em').attr('text-anchor', 'start')
    .attr('fill', PALETTE.ink)
    .style('font-family', 'system-ui, sans-serif').style('font-size', '11px')
    .text(d => truncate(d.segmento, NAME_TRUNC));
  labR.append('text').attr('dy', '1.0em').attr('text-anchor', 'start')
    .style('font-family', 'system-ui, sans-serif').style('font-size', '10px')
    .each(function (d) {
      const t = d3.select(this);
      t.append('tspan').attr('fill', PALETTE.inkMuted).text(fmt.copCompact(d.valor_p2) + '  ');
      t.append('tspan').attr('fill', d.delta_pct >= 0 ? PALETTE.positiveLight : PALETTE.negativeLight)
        .style('font-weight', '600')
        .text(isFinite(d.delta_pct)
          ? `${d.delta_pct >= 0 ? '▲' : '▼'} ${Math.abs(d.delta_pct).toFixed(1)}%` : '');
    });

  function highlight(seg) {
    lines.attr('stroke-opacity', d => d.segmento === seg ? 1 : 0.12);
    dotsLeft.attr('opacity', d => d.segmento === seg ? 1 : 0.18);
    dotsRight.attr('opacity', d => d.segmento === seg ? 1 : 0.18);
    labL.attr('opacity', d => d.segmento === seg ? 1 : 0.35);
    labR.attr('opacity', d => d.segmento === seg ? 1 : 0.35);
  }
  function unhighlight() {
    lines.attr('stroke-opacity', 0.7);
    dotsLeft.attr('opacity', 1); dotsRight.attr('opacity', 1);
    labL.attr('opacity', 1); labR.attr('opacity', 1);
  }

  lines
    .on('mouseover', (event, d) => {
      highlight(d.segmento);
      showTooltip(`
        <strong>${d.segmento}</strong><br>
        <span style="color:${PALETTE.inkMuted}">${p1Label}:</span> ${fmt.copCompact(d.valor_p1)}<br>
        <span style="color:${PALETTE.inkMuted}">${p2Label}:</span> ${fmt.copCompact(d.valor_p2)}<br>
        <span style="color:${d.delta_pct >= 0 ? PALETTE.positiveLight : PALETTE.negativeLight}">
          Δ ${d.delta_pct >= 0 ? '+' : ''}${d.delta_pct.toFixed(1)}%
        </span>`, event);
    })
    .on('mousemove', (event) => tooltip
      .style('left', (event.pageX + 14) + 'px')
      .style('top', (event.pageY - 10) + 'px'))
    .on('mouseout', () => { unhighlight(); hideTooltip(); });

  attachZoom(svg, zoomG);
}

window.SECOP = {
  renderAll,
  renderSankey,
  renderNetwork,
  renderArc,
  renderSlope,
  renderCartograma,
  renderDotDensity,
  renderPareto,
  renderPackedCircles,
  renderAnomalias,
  PALETTE
};
