'use strict';

function searchTreeLayout(records) {
    const children = new Map();
    for (const node of records) {
        if (node.parentId === null) continue;
        if (!children.has(node.parentId)) children.set(node.parentId, []);
        children.get(node.parentId).push(node);
    }

    // Reserve a horizontal slot for every recorded leaf, including future steps.
    const positions = new Map();
    let nextLeaf = 0;
    function place(node) {
        const branches = children.get(node.id);
        const centers = branches ? branches.map(place) : [nextLeaf++ * 184];
        const x = (centers[0] + centers.at(-1)) / 2;
        positions.set(node.id, { x, y: node.depth * 116 });
        return x;
    }

    if (records.length) {
        const rootX = place(records[0]);
        for (const position of positions.values()) position.x = Math.round(position.x - rootX);
    }
    return { positions, children };
}

function createSearchTree(workspace, bindFullscreen, presentResult) {
    const details = document.getElementById('searchTreeTemplate').content.firstElementChild.cloneNode(true);
    workspace.append(details);
    const frame = details.querySelector('.tree-frame');
    const canvas = details.querySelector('.tree-canvas');
    const meta = details.querySelector('.tree-meta');
    const placeholder = details.querySelector('.tree-placeholder');
    const picker = details.querySelector('.tree-node-select');
    const source = details.querySelector('.tree-source');
    const branchToggle = details.querySelector('.tree-branch-toggle');
    const completion = details.querySelector('.tree-completion');
    const reason = details.querySelector('.tree-reason');
    const unshown = details.querySelector('.tree-unshown');
    const modeButtons = [...details.querySelectorAll('[data-tree-mode]')];
    const playback = details.querySelector('.tree-playback');
    const first = details.querySelector('.tree-first');
    const previous = details.querySelector('.tree-previous');
    const play = details.querySelector('.tree-play');
    const next = details.querySelector('.tree-next');
    const last = details.querySelector('.tree-last');
    const slider = details.querySelector('.tree-step-range');
    const counter = details.querySelector('.tree-step-count');
    const speed = details.querySelector('.tree-speed');
    const playbackNote = details.querySelector('.tree-playback-note');
    const fields = details.querySelector('.tree-node-values');
    const heading = details.querySelector('.tree-node-heading');
    const nodePanel = heading.closest('.tree-node-panel');
    const matrixPanel = details.querySelector('.tree-reduced-matrix');
    const backgrounds = {
        branch: '#102d43', pruned: '#48232d', improved: '#163e30', completed: '#303443'
    };
    const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
    const collapsed = new Set();
    const recordsById = new Map();
    const stepsById = new Map();
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const stepInterval = 800;
    const edgeColors = { regular: '#768aa4', include: '#61c5dc', path: '#c4a472', active: '#ffd685' };
    const activeColor = '#ffd685';
    let records = [];
    let layout = searchTreeLayout(records);
    let visible = new Set();
    let pathEdges = new Set();
    let presentation = presentResult(null);
    let network = null;
    let nodes = null;
    let edges = null;
    let selected = null;
    let fullSelection = null;
    let fullView = null;
    let inSteps = false;
    let inSolution = false;
    let step = 1;
    let running = false;
    let timer = null;
    let reveal = null;

    function redraw() {
        if (!network || !details.open || !canvas.clientWidth) return;
        network.redraw();
    }

    function fit() {
        if (!network || !canvas.clientWidth) return;
        redraw();
        network.fit({ animation: false, maxZoomLevel: 1 });
    }

    const closeFullscreen = bindFullscreen(frame, details.querySelector('.tree-fullscreen'),
        details.querySelector('.tree-fullscreen-back'), fit);
    bindCanvasZoom(frame, () => network);

    function showNode(id) {
        const node = recordsById.get(id);
        selected = node.id;
        if (!inSteps) {
            fullSelection = id;
            picker.value = String(id);
        }
        network.selectNodes([id], false);
        heading.textContent = node.label;
        nodePanel.dataset.kind = node.kind;
        fields.replaceChildren(...node.fields.map(([key, label, text]) => {
            const row = document.createElement('div');
            const term = document.createElement('dt');
            const value = document.createElement('dd');
            term.textContent = label;
            row.dataset.treeField = key;
            if (key === 'status') term.className = 'sr-only';
            value.dataset.treeValue = key;
            value.textContent = text;
            row.append(term, value);
            return row;
        }));
        showReducedMatrix(node.matrix);
        completion.textContent = node.completion;
        const formula = document.createElement('strong');
        formula.textContent = node.comparison;
        reason.replaceChildren(formula, ` ${node.explanation}`);
        unshown.textContent = node.unshownChildren ? `Дочерних ветвей вне записи: ${node.unshownChildren}.` : '';
        branchToggle.hidden = !layout.children.has(id);
        branchToggle.textContent = collapsed.has(id) ? 'Раскрыть дочерние ветви' : 'Свернуть дочерние ветви';
        branchToggle.setAttribute('aria-expanded', String(!collapsed.has(id)));
    }

    function showReducedMatrix(matrix) {
        matrixPanel.hidden = !matrix;
        matrixPanel.replaceChildren();
        if (!matrix) return;
        if (!matrix.rows.length) {
            matrixPanel.textContent = 'Активная матрица пуста. Все дуги выбраны.';
            return;
        }
        const table = document.createElement('table');
        table.createCaption().textContent = 'Приведённая матрица';
        const header = table.createTHead().insertRow();
        const addHeading = (row,value,scope) => {
            const th = document.createElement('th');
            th.textContent = value;
            th.scope = scope;
            row.append(th);
        };
        addHeading(header,'→','col');
        matrix.cols.forEach(city=>addHeading(header,city,'col'));
        const body = table.createTBody();
        matrix.rows.forEach((city,i)=>{
            const row = body.insertRow();
            addHeading(row,city,'row');
            matrix.cols.forEach((_,j) => {
                const cell = row.insertCell();
                cell.textContent = matrix.values[i * matrix.cols.length + j];
                if (cell.textContent === '0') cell.className = 'matrix-zero';
                if (cell.textContent === '∞') cell.className = 'matrix-infinity';
            });
        });
        matrixPanel.append(table);
    }

    function edgeStyle(id, opacity = 1) {
        const active = inSteps && records[step - 1].id === id;
        const onPath = pathEdges.has(id);
        const include = recordsById.get(id).arcChoice === 'include';
        return {
            id, width: active ? 3 : onPath ? 2.1 : 1.25,
            color: { color: active ? edgeColors.active : onPath ? edgeColors.path : include ? edgeColors.include : edgeColors.regular,
                inherit: false, opacity },
            font: { color: `rgba(223, 232, 248, ${opacity})` }
        };
    }

    function drawAnnotations(ctx) {
        ctx.save();
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        for (const id of visible) {
            const node = recordsById.get(id);
            const { x, y } = layout.positions.get(id);
            ctx.globalAlpha = reveal?.id === id ? reveal.opacity : 1;
            const marker = `${node.unshownChildren ? ' ⋯' : ''}${collapsed.has(id) ? ' ▸' : ''}`;
            const label = `${node.annotation}${marker}`;
            ctx.font = '16px Segoe UI, sans-serif';
            ctx.strokeStyle = '#0b1427';
            ctx.lineWidth = 4;
            ctx.textAlign = 'left';
            ctx.strokeText(label, x + 39, y);
            ctx.fillStyle = node.kind === 'pruned' ? '#ef929e' : '#9bdeec';
            ctx.fillText(label, x + 39, y);
            if (node.caption) {
                ctx.textAlign = 'center';
                ctx.strokeText(node.caption,x,y+43);
                ctx.fillStyle = '#8de9ff';
                ctx.fillText(node.caption,x,y+43);
            }
            if (node.kind === 'pruned') {
                ctx.textAlign = 'center';
                ctx.font = 'bold 16px Segoe UI, sans-serif';
                ctx.fillStyle = '#ff9da3';
                ctx.fillText('×', x + 27, y - 24);
            }
            if (id === selected) {
                ctx.beginPath();
                ctx.arc(x, y, 33, 0, 2 * Math.PI);
                ctx.strokeStyle = activeColor;
                ctx.lineWidth = inSteps ? 2.5 : 2;
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    function createNetwork() {
        nodes = new vis.DataSet();
        edges = new vis.DataSet();
        const styles = getComputedStyle(details);
        const groups = Object.fromEntries(Object.entries(backgrounds).map(([name, background]) => {
            const border = styles.getPropertyValue(`--tree-${name}`).trim();
            return [name, { color: { background, border },
                shapeProperties: { borderDashes: name === 'pruned' ? [4, 3] : false } }];
        }));
        network = new vis.Network(canvas, { nodes, edges }, {
            physics: false,
            layout: { improvedLayout: false },
            groups,
            nodes: { shape: 'circle', margin: 8, widthConstraint: { minimum: 35 }, borderWidth: 2,
                chosen: false, font: { color: '#edf4ff', size: 18, face: 'Segoe UI' } },
            edges: { smooth: false, arrows: { to: { enabled: true, scaleFactor: 0.62 } }, chosen: false,
                font: { size: 14, face: 'Segoe UI', align: 'horizontal', strokeColor: '#0b1427', strokeWidth: 4 } },
            interaction: { dragNodes: false, dragView: true, zoomView: true, selectConnectedEdges: false }
        });
        network.on('afterDrawing', drawAnnotations);
        network.on('click', ({ nodes: ids }) => {
            if (!ids.length) network.selectNodes([selected], false);
            else if (inSteps) seek(stepsById.get(ids[0]));
            else showNode(ids[0]);
        });
    }

    function updateReveal(id, opacity) {
        nodes.update({ id, opacity, font: { color: `rgba(237, 244, 255, ${opacity})` } });
        if (recordsById.get(id).parentId !== null) edges.update(edgeStyle(id, opacity));
    }

    function finishReveal() {
        if (!reveal) return;
        const { id, frameId } = reveal;
        cancelAnimationFrame(frameId);
        reveal = null;
        updateReveal(id, 1);
    }

    function animateReveal(id) {
        const start = performance.now();
        reveal = { id, opacity: 0.18, frameId: null };
        updateReveal(id, reveal.opacity);
        function tick(now) {
            const progress = Math.min(1, (now - start) / 160);
            reveal.opacity = 0.18 + 0.82 * (1 - (1 - progress) ** 2);
            updateReveal(id, reveal.opacity);
            if (progress === 1) reveal = null;
            else reveal.frameId = requestAnimationFrame(tick);
        }
        reveal.frameId = requestAnimationFrame(tick);
    }

    function updateMeta() {
        const visits = presentation.recordedVisits ?? records.length;
        const messages = inSolution ? ['Сохранённая цепочка решения. Остальные ветви здесь скрыты.'] :
            [`Записано ${format.format(visits)} из ${format.format(presentation.totalVisited)} посещённых узлов.`];
        if (!inSolution && records.length > visits) messages.push(`Шагов завершения ${format.format(records.length-visits)}.`);
        if (!inSteps && visible.size < records.length) messages.push(`На схеме ${format.format(visible.size)} узлов.`);
        if (presentation.truncated && !inSolution) messages.push(`Достигнут лимит записи дерева в ${format.format(visits)} посещений.`);
        messages.push(...presentation.messages);
        const text = messages.join(' ');
        if (meta.textContent !== text) meta.textContent = text;
    }

    function render(animate = false) {
        finishReveal();
        const before = visible;
        const previousPath = pathEdges;
        visible = new Set();
        pathEdges = new Set();
        if (inSteps) {
            for (let node = records[step - 1]; node.parentId !== null; node = recordsById.get(node.parentId)) {
                pathEdges.add(node.id);
                collapsed.delete(node.parentId);
            }
        }

        const addedNodes = [];
        const addedEdges = [];
        for (const node of records.slice(0, inSteps ? step : records.length)) {
            if (node.parentId !== null && (!visible.has(node.parentId) || collapsed.has(node.parentId))) continue;
            visible.add(node.id);
            if (before.has(node.id)) continue;
            addedNodes.push({ id: node.id, ...layout.positions.get(node.id), group: node.kind, label: node.label });
            if (node.parentId === null) continue;
            addedEdges.push({ ...edgeStyle(node.id), from: node.parentId, to: node.id, label: node.transition });
        }
        const removed = [...before].filter(id => !visible.has(id));
        if (removed.length) {
            edges.remove(removed);
            nodes.remove(removed);
        }
        if (addedNodes.length) nodes.add(addedNodes);
        if (addedEdges.length) edges.add(addedEdges);
        const changed = [...new Set([...previousPath, ...pathEdges])].filter(id => before.has(id) && visible.has(id));
        if (changed.length) edges.update(changed.map(id => edgeStyle(id)));

        let target = records[0].id;
        if (inSteps) {
            target = records[step - 1].id;
        } else {
            const options = [...visible].map(id => new Option(recordsById.get(id).option, id));
            picker.replaceChildren(...options);
            if (visible.has(fullSelection)) target = fullSelection;
        }
        showNode(target);
        updateMeta();
        if (animate && !reducedMotion.matches && !before.has(target)) animateReveal(target);
        else redraw();
    }

    function followStep() {
        const point = network.canvasToDOM(layout.positions.get(selected));
        const scale = network.getScale();
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const marginX = Math.min(42, width * 0.14);
        const marginY = Math.min(52, height * 0.14);
        let left = point.x;
        let right = point.x;
        let top = point.y;
        let bottom = point.y;
        // Keep as much of the active chain onscreen as fits at the current scale.
        for (let node = recordsById.get(selected); node.parentId !== null; node = recordsById.get(node.parentId)) {
            const parent = network.canvasToDOM(layout.positions.get(node.parentId));
            const nextLeft = Math.min(left, parent.x);
            const nextRight = Math.max(right, parent.x);
            const nextTop = Math.min(top, parent.y);
            const nextBottom = Math.max(bottom, parent.y);
            if (nextRight - nextLeft > width - 2 * marginX || nextBottom - nextTop > height - 2 * marginY) break;
            left = nextLeft;
            right = nextRight;
            top = nextTop;
            bottom = nextBottom;
        }
        const dx = left < marginX ? left - marginX : Math.max(0, right - width + marginX);
        const dy = top < marginY ? top - marginY : Math.max(0, bottom - height + marginY);
        if (dx === 0 && dy === 0) return;
        const current = network.getViewPosition();
        network.moveTo({ position: { x: current.x + dx / scale, y: current.y + dy / scale }, scale,
            animation: !reducedMotion.matches && { duration: 160, easingFunction: 'easeInOutQuad' } });
    }

    function updateControls() {
        const count = records.length;
        slider.max = Math.max(count, 1);
        slider.value = step;
        slider.disabled = count < 2;
        const label = `Шаг ${format.format(step)} из ${format.format(count)}`;
        counter.textContent = label;
        slider.setAttribute('aria-valuetext', label);
        first.disabled = previous.disabled = step <= 1;
        last.disabled = next.disabled = step >= count;
        play.disabled = step >= count;
        play.title = play.querySelector('span').textContent = running ? 'Пауза' : 'Запустить';
        play.querySelector('use').setAttribute('href', running ? '#i-pause' : '#i-play');

        const notes = [];
        if (presentation.truncated && !inSolution) notes.push(`Воспроизведение охватывает первые ${format.format(presentation.recordedVisits ?? count)} посещённых узлов.`);
        if (count && step === count) notes.push('Конец сохранённой последовательности.');
        const note = notes.join(' ');
        if (playbackNote.textContent !== note) playbackNote.textContent = note;
    }

    function pause() {
        clearTimeout(timer);
        timer = null;
        running = false;
        finishReveal();
        updateControls();
    }

    function changeStep(value) {
        const target = Math.min(records.length, Math.max(1, value));
        if (target === step) return;
        const forward = target === step + 1;
        step = target;
        if (step === records.length) pause();
        render(forward);
        updateControls();
        followStep();
    }

    function seek(value) {
        pause();
        changeStep(value);
    }

    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            changeStep(step + 1);
            if (running) schedule();
        }, stepInterval / Number(speed.value));
    }

    function updateMode() {
        for (const button of modeButtons) button.setAttribute('aria-pressed', String((button.dataset.treeMode === 'steps') === inSteps));
        playback.hidden = !inSteps;
        picker.closest('label').hidden = inSteps;
        updateControls();
    }

    function switchMode(toSteps) {
        if (inSteps === toSteps) return;
        pause();
        inSteps = toSteps;
        if (inSteps) fullView = { position: network.getViewPosition(), scale: network.getScale() };
        updateMode();
        render();
        if (!inSteps && fullView) network.moveTo(fullView);
        else if (network.getScale() < 0.72) {
            network.moveTo({ position: layout.positions.get(selected), scale: 0.85 });
        } else followStep();
    }

    function open() {
        if (!details.open) { pause(); return; }
        if (!records.length) return;
        if (network) { redraw(); return; }
        createNetwork();
        render();
        fit();
    }

    function setResult(next) {
        pause();
        closeFullscreen();
        presentation = presentResult(next);
        inSteps = false;
        inSolution = false;
        speed.value = '1';
        source.hidden = !presentation.solutionNodes?.length;
        source.textContent = 'Цепочка решения';
        loadRecords(presentation.nodes);
        const hasNodes = records.length > 0;
        frame.classList.toggle('hidden', !hasNodes);
        placeholder.classList.toggle('hidden', hasNodes);
        placeholder.textContent = presentation.emptyMessage;
        if (!next) details.open = false;
        open();
    }

    function loadRecords(nextRecords) {
        network?.destroy();
        network = nodes = edges = null;
        selected = fullSelection = fullView = null;
        step = 1;
        visible.clear();
        pathEdges.clear();
        collapsed.clear();
        recordsById.clear();
        stepsById.clear();
        records = nextRecords;
        records.forEach((node, index) => {
            recordsById.set(node.id, node);
            stepsById.set(node.id, index + 1);
        });
        layout = searchTreeLayout(records);
        updateMode();
        picker.replaceChildren();
        meta.textContent = '';
        heading.textContent = '';
        fields.replaceChildren();
        showReducedMatrix(null);
        for (const field of [completion,reason,unshown]) field.textContent = '';
        branchToggle.hidden = true;
    }

    details.addEventListener('toggle', open);
    details.querySelector('.tree-find').addEventListener('click', fit);
    source.addEventListener('click', () => {
        pause();
        inSolution = !inSolution;
        source.textContent = inSolution ? 'Вернуться к записи поиска' : 'Цепочка решения';
        loadRecords(inSolution ? presentation.solutionNodes : presentation.nodes);
        open();
    });
    for (const button of modeButtons) button.addEventListener('click', () => switchMode(button.dataset.treeMode === 'steps'));
    first.addEventListener('click', () => seek(1));
    previous.addEventListener('click', () => seek(step - 1));
    next.addEventListener('click', () => seek(step + 1));
    last.addEventListener('click', () => seek(records.length));
    slider.addEventListener('input', () => seek(slider.valueAsNumber));
    speed.addEventListener('change', () => { if (running) schedule(); });
    play.addEventListener('click', () => {
        if (running) pause();
        else {
            running = true;
            updateControls();
            schedule();
        }
    });
    picker.addEventListener('change', () => {
        const id = recordsById.has(picker.value) ? picker.value : Number(picker.value);
        showNode(id);
        network.focus(id, { scale: Math.max(0.85, network.getScale()), animation: false });
    });
    branchToggle.addEventListener('click', () => {
        if (collapsed.has(selected)) collapsed.delete(selected);
        else collapsed.add(selected);
        render();
    });

    return { setResult, redraw, pause };
}
