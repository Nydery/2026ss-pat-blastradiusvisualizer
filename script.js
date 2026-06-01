// Application State
let nodes = [];
let edges = [];
let activeTarget = null;
let affectedNodes = new Set();

// Viewport & Interaction
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
let panOffset = { x: 0, y: 0 };
let currentZoom = 1;
let isPanning = false;
let panStart = {};
let draggedNode = null;
let dragOffset = { x: 0, y: 0 };

// Fallback dataset for demonstration
const DEMO_DATA = `com.example:demo-app:jar:1.0.0
+- org.springframework.boot:spring-boot-starter-web:jar:3.1.2:compile
|  +- org.springframework.boot:spring-boot-starter-json:jar:3.1.2:compile
|  |  +- com.fasterxml.jackson.core:jackson-databind:jar:2.15.2:compile
|  |  |  +- com.fasterxml.jackson.core:jackson-annotations:jar:2.15.2:compile
|  |  |  \\- com.fasterxml.jackson.core:jackson-core:jar:2.15.2:compile
|  |  \\- com.fasterxml.jackson.datatype:jackson-datatype-jdk8:jar:2.15.2:compile
|  +- org.springframework.boot:spring-boot-starter-tomcat:jar:3.1.2:compile
|  |  +- org.apache.tomcat.embed:tomcat-embed-core:jar:10.1.11:compile
|  |  \\- org.apache.tomcat.embed:tomcat-embed-websocket:jar:10.1.11:compile
|  +- org.springframework:spring-web:jar:6.0.11:compile
|  |  \\- io.micrometer:micrometer-observation:jar:1.11.2:compile
|  |     \\- io.micrometer:micrometer-commons:jar:1.11.2:compile
|  \\- org.springframework:spring-webmvc:jar:6.0.11:compile
|     +- org.springframework:spring-aop:jar:6.0.11:compile
|     +- org.springframework:spring-context:jar:6.0.11:compile
|     \\- org.springframework:spring-expression:jar:6.0.11:compile
\\- org.slf4j:slf4j-api:jar:2.0.7:compile`;

// Maven Tree Parser
function parseDependencyTree(rawInput) {
  const lines = rawInput.split(/\r?\n/);
  
  const parsedNodes = [];
  const parsedEdges = [];
  const nodeMap = new Map();
  let idCounter = 0;
  const stack = []; 

  const prefixRegex = /^([| \+\-\\]+)/;

  for (let line of lines) {
    line = line.replace(/^\[[A-Z]+\]\s*/, '');
    if (!line.trim()) continue;

    const match = line.match(prefixRegex);
    const prefix = match ? match[1] : '';
    let artifactStr = line.substring(prefix.length).trim();

    artifactStr = artifactStr.replace(/\s*\(.*?\)/g, '');

    if (!artifactStr || artifactStr.startsWith('-')) continue;
    if (artifactStr.indexOf(':') === -1) continue;

    const depth = Math.floor(prefix.length / 3);

    const parts = artifactStr.split(':');
    const name = parts.length > 1 ? parts[1] : artifactStr;

    let nodeId;
    if (nodeMap.has(artifactStr)) {
      nodeId = nodeMap.get(artifactStr).id;
    } else {
      nodeId = idCounter++;
      const node = { id: nodeId, name: name, fullName: artifactStr, x: 0, y: 0, r: 18 };
      parsedNodes.push(node);
      nodeMap.set(artifactStr, node);
    }

    while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
      stack.pop();
    }
    
    if (stack.length > 0) {
      parsedEdges.push({ from: stack[stack.length - 1].id, to: nodeId });
    }

    stack.push({ depth, id: nodeId });
  }
  
  return { nodes: parsedNodes, edges: parsedEdges };
}

// Impact Analysis (Reverse Breadth-First Search)
function calculateBlastRadius(targetName) {
  const dependencyGraph = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    dependencyGraph.get(edge.to).push(edge.from);
  }

  const targetIds = nodes.filter(node => node.name === targetName).map(node => node.id);
  const visitedNodes = new Set(targetIds);
  const queue = [...targetIds];
  const depthMap = new Map(targetIds.map(id => [id, 0]));

  while (queue.length) {
    const currentId = queue.shift();
    const dependentParents = dependencyGraph.get(currentId) || [];
    
    for (const parentId of dependentParents) {
      if (!visitedNodes.has(parentId)) {
        visitedNodes.add(parentId);
        depthMap.set(parentId, (depthMap.get(currentId) || 0) + 1);
        queue.push(parentId);
      }
    }
  }
  
  for (const id of targetIds) {
    depthMap.delete(id);
  }
  
  return { affected: visitedNodes, depthMap, targetIds: new Set(targetIds) };
}

// Force-Directed Layout Algorithm
function applyForceLayout(graphNodes, graphEdges, width, height) {
  graphNodes.forEach((node, index) => {
    const angle = (index / graphNodes.length) * 2 * Math.PI;
    const radius = Math.min(width, height) * 0.35;
    node.x = width / 2 + radius * Math.cos(angle);
    node.y = height / 2 + radius * Math.sin(angle);
    node.vx = 0; node.vy = 0;
  });
  
  if (graphNodes.length) { 
    graphNodes[0].x = width / 2; 
    graphNodes[0].y = height / 2; 
  }

  const optimalDistance = Math.sqrt((width * height) / graphNodes.length);
  const iterations = 300;

  for (let iter = 0; iter < iterations; iter++) {
    const coolingFactor = 1 - iter / iterations;
    
    for (let i = 0; i < graphNodes.length; i++) {
      graphNodes[i].fx = 0; graphNodes[i].fy = 0;
      for (let j = 0; j < graphNodes.length; j++) {
        if (i === j) continue;
        const dx = graphNodes[i].x - graphNodes[j].x;
        const dy = graphNodes[i].y - graphNodes[j].y;
        const distance = Math.max(Math.sqrt(dx*dx + dy*dy), 1);
        const force = (optimalDistance * optimalDistance) / distance;
        graphNodes[i].fx += (dx / distance) * force;
        graphNodes[i].fy += (dy / distance) * force;
      }
    }
    
    for (const edge of graphEdges) {
      const source = graphNodes[edge.from];
      const target = graphNodes[edge.to];
      if (!source || !target) continue;
      
      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const distance = Math.max(Math.sqrt(dx*dx + dy*dy), 1);
      const force = (distance * distance) / optimalDistance;
      const forceX = (dx / distance) * force;
      const forceY = (dy / distance) * force;
      
      source.fx += forceX; source.fy += forceY;
      target.fx -= forceX; target.fy -= forceY;
    }
    
    for (const node of graphNodes) {
      const magnitude = Math.sqrt(node.fx*node.fx + node.fy*node.fy);
      const maxDisplacement = 40 * coolingFactor + 2;
      
      if (magnitude > 0) {
        node.x += (node.fx / magnitude) * Math.min(magnitude, maxDisplacement);
        node.y += (node.fy / magnitude) * Math.min(magnitude, maxDisplacement);
      }
      node.x = Math.max(40, Math.min(width - 40, node.x));
      node.y = Math.max(40, Math.min(height - 40, node.y));
    }
  }
}

// Main Controllers
function handleAnalyzeClick() {
  const rawInput = document.getElementById('maven-input').value.trim();
  if (!rawInput) { 
    alert('Please paste Maven dependency tree output.'); 
    return; 
  }

  const parsedTree = parseDependencyTree(rawInput);
  nodes = parsedTree.nodes;
  edges = parsedTree.edges;
  activeTarget = null;
  affectedNodes = new Set();

  const selectElement = document.getElementById('target-select');
  selectElement.innerHTML = '<option value="">— select an artifact —</option>';
  
  const packageNames = [...new Set(nodes.map(node => node.name))].sort();
  for (const name of packageNames) {
    const option = document.createElement('option');
    option.value = name; 
    option.textContent = name;
    selectElement.appendChild(option);
  }

  resizeCanvasArea();
  applyLayoutAndRender();
  document.getElementById('empty-state').style.display = 'none';
  refreshDashboardStats(null, new Set());
}

function applyLayoutAndRender() {
  const width = canvas.width;
  const height = canvas.height;
  applyForceLayout(nodes, edges, width, height);
  renderCanvas();
}

function handleTargetSelection() {
  activeTarget = document.getElementById('target-select').value || null;
  let affectedIds = new Set();
  let targetIds = new Set();
  let depthMap = new Map();
  
  if (activeTarget) {
    const analysis = calculateBlastRadius(activeTarget);
    affectedIds = analysis.affected;
    targetIds = analysis.targetIds;
    depthMap = analysis.depthMap;
  }
  
  affectedNodes = affectedIds;
  refreshDashboardStats(activeTarget, affectedIds, targetIds);
  refreshAffectedList(depthMap, targetIds);
  renderCanvas(targetIds, depthMap);
}

// UI Updaters
function refreshDashboardStats(target, affectedSet, targetIds = new Set()) {
  const totalPackages = nodes.length;
  const affectedCount = target ? (affectedSet.size - targetIds.size) : 0;
  const percentage = totalPackages ? Math.round((affectedCount / totalPackages) * 100) : 0;
  
  document.getElementById('stat-total').textContent = totalPackages || '—';
  document.getElementById('stat-affected').textContent = target ? affectedCount : '—';
  document.getElementById('stat-pct').textContent = target ? percentage + '%' : '—';
}

function refreshAffectedList(depthMap, targetIds) {
  const listContainer = document.getElementById('affected-list');
  listContainer.innerHTML = '';
  
  if (!activeTarget) return;

  const sortedEntries = [...depthMap.entries()]
    .filter(([id]) => !targetIds.has(id))
    .sort((a, b) => a[1] - b[1]);

  for (const [id, depth] of sortedEntries) {
    const node = nodes[id];
    if (!node) continue;
    
    const listItem = document.createElement('div');
    listItem.className = 'affected-item';
    listItem.onclick = () => focusNode(id);
    
    const depthClass = depth === 1 ? 'depth-1' : depth === 2 ? 'depth-2' : depth === 3 ? 'depth-3' : 'depth-n';
    listItem.innerHTML = `<span class="pkg-name">${node.name}</span><span class="depth-badge ${depthClass}">d${depth}</span>`;
    listContainer.appendChild(listItem);
  }
}

function focusNode(nodeId) {
  const node = nodes[nodeId];
  if (!node) return;
  
  panOffset.x = canvas.width / 2 - node.x * currentZoom;
  panOffset.y = canvas.height / 2 - node.y * currentZoom;
  renderCanvas(null, null);
}

// Rendering Logic
function resolveNodeTheme(node, targetIds, depthMap) {
  if (!activeTarget) return { fill: '#f8fafc', stroke: '#94a3b8' };
  if (targetIds && targetIds.has(node.id)) return { fill: '#fef2f2', stroke: '#ef4444' };
  if (!depthMap || !depthMap.has(node.id)) return { fill: '#f0fdf4', stroke: '#22c55e' };
  
  const depth = depthMap.get(node.id);
  if (depth === 1) return { fill: '#fffbeb', stroke: '#f59e0b' };
  if (depth === 2) return { fill: '#fff7ed', stroke: '#f97316' };
  
  return { fill: '#f8fafc', stroke: '#94a3b8' };
}

function renderCanvas(targetIds, depthMap) {
  if (!nodes.length) return;
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  ctx.save();
  ctx.translate(panOffset.x, panOffset.y);
  ctx.scale(currentZoom, currentZoom);

  for (const edge of edges) {
    const source = nodes[edge.from];
    const target = nodes[edge.to];
    if (!source || !target) continue;
    
    const isAffected = activeTarget && depthMap && (depthMap.has(target.id) || (targetIds && targetIds.has(target.id)));
    const edgeColor = isAffected ? '#f97316' : '#cbd5e1'; 
    
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const angle = Math.atan2(dy, dx);
    
    const targetRadius = target.id === 0 ? 22 : 16;
    const endX = target.x - targetRadius * Math.cos(angle);
    const endY = target.y - targetRadius * Math.sin(angle);

    ctx.beginPath();
    ctx.moveTo(source.x, source.y);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = edgeColor;
    ctx.lineWidth = isAffected ? 2.0 : 1.2;
    ctx.stroke();

    const headLength = 8; 
    const arrowAngle = Math.PI / 6; 
    
    ctx.beginPath();
    ctx.moveTo(endX, endY);
    ctx.lineTo(
      endX - headLength * Math.cos(angle - arrowAngle), 
      endY - headLength * Math.sin(angle - arrowAngle)
    );
    ctx.lineTo(
      endX - headLength * Math.cos(angle + arrowAngle), 
      endY - headLength * Math.sin(angle + arrowAngle)
    );
    ctx.closePath();
    ctx.fillStyle = edgeColor;
    ctx.fill();
  }

  for (const node of nodes) {
    const theme = resolveNodeTheme(node, targetIds, depthMap);
    const radius = node.id === 0 ? 22 : 16;

    ctx.beginPath();
    ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = theme.fill;
    ctx.fill();
    ctx.strokeStyle = theme.stroke;
    ctx.lineWidth = node.id === 0 ? 3 : 2;
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = `${node.id === 0 ? 700 : 500} ${Math.max(9, 12 / Math.max(currentZoom, 0.5))}px JetBrains Mono`;
    ctx.textAlign = 'center';
    
    const displayLabel = node.name.length > 12 ? node.name.slice(0, 11) + '…' : node.name;
    ctx.fillText(displayLabel, node.x, node.y + radius + 14);
  }

  ctx.restore();
}

// Interaction & Event Listeners
function resizeCanvasArea() {
  const container = document.getElementById('main');
  canvas.width = container.clientWidth;
  canvas.height = container.clientHeight;
  panOffset = { x: 0, y: 0 }; 
  currentZoom = 1;
}

window.addEventListener('resize', () => {
  resizeCanvasArea();
  if (nodes.length) applyLayoutAndRender();
});

function calculateWorldCoordinates(event) {
  const boundingBox = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - boundingBox.left - panOffset.x) / currentZoom,
    y: (event.clientY - boundingBox.top - panOffset.y) / currentZoom
  };
}

function detectNodeHit(worldX, worldY) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const radius = node.id === 0 ? 22 : 16;
    const dx = worldX - node.x;
    const dy = worldY - node.y;
    if (dx*dx + dy*dy <= radius*radius) return node;
  }
  return null;
}

canvas.addEventListener('mousedown', event => {
  const position = calculateWorldCoordinates(event);
  const hitNode = detectNodeHit(position.x, position.y);
  
  if (hitNode) {
    draggedNode = hitNode;
    dragOffset.x = position.x - hitNode.x;
    dragOffset.y = position.y - hitNode.y;
  } else {
    isPanning = true;
    panStart = { x: event.clientX - panOffset.x, y: event.clientY - panOffset.y };
  }
});

canvas.addEventListener('mousemove', event => {
  const position = calculateWorldCoordinates(event);
  
  if (draggedNode) {
    draggedNode.x = position.x - dragOffset.x;
    draggedNode.y = position.y - dragOffset.y;
    const analysis = activeTarget ? calculateBlastRadius(activeTarget) : null;
    renderCanvas(analysis?.targetIds, analysis?.depthMap);
  } else if (isPanning) {
    panOffset.x = event.clientX - panStart.x;
    panOffset.y = event.clientY - panStart.y;
    const analysis = activeTarget ? calculateBlastRadius(activeTarget) : null;
    renderCanvas(analysis?.targetIds, analysis?.depthMap);
  }

  const hitNode = detectNodeHit(position.x, position.y);
  const tooltipEl = document.getElementById('tooltip');
  
  if (hitNode) {
    const analysis = activeTarget ? calculateBlastRadius(activeTarget) : null;
    const isTarget = analysis?.targetIds.has(hitNode.id);
    const depth = analysis?.depthMap.get(hitNode.id);
    
    document.getElementById('tt-name').textContent = hitNode.name;
    document.getElementById('tt-detail').textContent = hitNode.fullName;
    
    const statusEl = document.getElementById('tt-status');
    if (isTarget) { 
      statusEl.textContent = '⚠ Breaking target'; 
      statusEl.className = 'tooltip-status status-target'; 
    } else if (depth !== undefined) { 
      statusEl.textContent = `Affected (depth ${depth})`; 
      statusEl.className = 'tooltip-status status-affected'; 
    } else if (!activeTarget) { 
      statusEl.textContent = ''; 
      statusEl.className = ''; 
    } else { 
      statusEl.textContent = '✓ Unaffected'; 
      statusEl.className = 'tooltip-status status-safe'; 
    }

    tooltipEl.style.left = (event.clientX - canvas.getBoundingClientRect().left + 14) + 'px';
    tooltipEl.style.top = (event.clientY - canvas.getBoundingClientRect().top - 20) + 'px';
    tooltipEl.classList.add('visible');
  } else {
    tooltipEl.classList.remove('visible');
  }
});

canvas.addEventListener('mouseup', () => { draggedNode = null; isPanning = false; });
canvas.addEventListener('mouseleave', () => { draggedNode = null; isPanning = false; });

canvas.addEventListener('wheel', event => {
  event.preventDefault();
  const boundingBox = canvas.getBoundingClientRect();
  const clientX = event.clientX - boundingBox.left;
  const clientY = event.clientY - boundingBox.top;
  
  const zoomMultiplier = event.deltaY > 0 ? 0.9 : 1.1;
  const calculatedZoom = Math.max(0.2, Math.min(5, currentZoom * zoomMultiplier));
  
  panOffset.x = clientX - (clientX - panOffset.x) * (calculatedZoom / currentZoom);
  panOffset.y = clientY - (clientY - panOffset.y) * (calculatedZoom / currentZoom);
  currentZoom = calculatedZoom;
  
  const analysis = activeTarget ? calculateBlastRadius(activeTarget) : null;
  renderCanvas(analysis?.targetIds, analysis?.depthMap);
}, { passive: false });

function loadExampleData() {
  document.getElementById('maven-input').value = DEMO_DATA;
  handleAnalyzeClick();
}

// Bootstrap Initialization
resizeCanvasArea();