'use strict';

function createSearchTree(workspace, bindFullscreen) {
    const details = document.getElementById('searchTreeTemplate').content.firstElementChild.cloneNode(true);
    workspace.append(details);
    const frame = details.querySelector('.tree-frame');
    const canvas = details.querySelector('.tree-canvas');
    const meta = details.querySelector('.tree-meta');
    const placeholder = details.querySelector('.tree-placeholder');
    const picker = details.querySelector('select');
    const branchToggle = details.querySelector('.tree-branch-toggle');
    const completion = details.querySelector('.tree-completion');
    const reason = details.querySelector('.tree-reason');
    const unshown = details.querySelector('.tree-unshown');
    const fields = Object.fromEntries(Array.from(details.querySelectorAll('[data-tree-value]'),
        field => [field.dataset.treeValue, field]));
    const decisions = {
        branch: { label: 'Ветвление', background: '#102d43' },
        pruned: { label: 'Отсечение по нижней границе', background: '#48232d' },
        improved: { label: 'Полный маршрут с улучшением', background: '#163e30' },
        completed: { label: 'Полный маршрут без улучшения', background: '#303443' }
    };
    const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
    const collapsed = new Set();
    const parents = new Set();
    let result = null;
    let network = null;
    let selected = null;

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

    function routeText(path) {
        return path.map(city => city + 1).join(' → ');
    }

    function routeLabel(path) {
        if (path.length <= 5) return routeText(path);
        return `${routeText(path.slice(0, 2))} → … → ${routeText(path.slice(-2))}`;
    }

    function explain(node) {
        const bound = format.format(node.bound);
        const upper = format.format(node.upperBound);
        switch (node.reason) {
            case 'lower-bound-below-upper-bound':
                return `L = ${bound} < U = ${upper}. Продолжения частичного маршрута ещё могут улучшить результат, поэтому поиск ветвится.`;
            case 'lower-bound-at-least-upper-bound':
                return `L = ${bound} ≥ U = ${upper}. Ни одно продолжение не даст меньшую стоимость, поэтому ветвь отсекается.`;
            case 'complete-cost-below-upper-bound':
                return `Стоимость ${bound} < U = ${upper}. Верхняя граница обновляется до ${bound}.`;
            case 'complete-cost-at-least-upper-bound':
                return `Стоимость ${bound} ≥ U = ${upper}. Сохраняется текущая верхняя граница.`;
        }
    }

    function showNode(id) {
        const node = result.tree.nodes[id - 1];
        selected = node.id;
        picker.value = String(id);
        network.selectNodes([id], false);
        const values = {
            path: routeText(node.path), cost: format.format(node.cost), bound: format.format(node.bound),
            upperBound: format.format(node.upperBound), depth: node.depth, visit: node.visit,
            status: decisions[node.decision].label
        };
        for (const [key, value] of Object.entries(values)) fields[key].textContent = value;

        completion.textContent = '';
        if (node.totalCost !== null) {
            const total = format.format(node.totalCost);
            if (node.returnCost === null) {
                completion.textContent = `Итоговая стоимость пути = ${total}.`;
            } else {
                const from = node.path.at(-1) + 1;
                const to = node.path[0] + 1;
                completion.textContent = `Возврат ${from} → ${to} стоит ${format.format(node.returnCost)}. ` +
                    `Итоговая стоимость тура = ${format.format(node.cost)} + ${format.format(node.returnCost)} = ${total}.`;
            }
        }
        reason.textContent = explain(node);
        unshown.textContent = node.unshownChildren ? `Дочерних ветвей вне записи: ${node.unshownChildren}.` : '';
        branchToggle.hidden = !parents.has(id);
        branchToggle.textContent = collapsed.has(id) ? 'Раскрыть дочерние ветви' : 'Свернуть дочерние ветви';
        branchToggle.setAttribute('aria-expanded', String(!collapsed.has(id)));
    }

    function render() {
        const tree = result.tree;
        const visible = new Set();
        const nodes = [];
        const edges = [];
        const options = [];
        for (const node of tree.nodes) {
            if (node.parentId !== null && (!visible.has(node.parentId) || collapsed.has(node.parentId))) continue;
            visible.add(node.id);
            const marker = collapsed.has(node.id) ? ' ▸' : '';
            const ellipsis = node.unshownChildren ? '  ⋯' : '';
            nodes.push({ id: node.id, level: node.depth, group: node.decision,
                label: `${routeLabel(node.path)}${marker}\nL = ${format.format(node.bound)}${ellipsis}` });
            if (node.parentId !== null) edges.push({ from: node.parentId, to: node.id });
            options.push(new Option(`№ ${node.visit} · ${routeText(node.path)}`, node.id));
        }
        picker.replaceChildren(...options);
        const messages = [`Записано ${format.format(tree.displayedNodes)} из ${format.format(tree.totalVisited)} посещённых узлов.`];
        if (visible.size < tree.displayedNodes) messages.push(`На схеме ${format.format(visible.size)} узлов.`);
        if (tree.truncated) messages.push('Достигнут лимит записи дерева в 300 узлов.');
        if (result.timedOut) messages.push('Поиск остановлен по лимиту. Оптимальность не доказана.');
        if (result.isOptimal && !result.improved) {
            messages.push(`Поиск подтвердил начальную верхнюю границу U = ${format.format(result.initialCost)}.`);
        }
        meta.textContent = messages.join(' ');

        const data = { nodes, edges };
        if (network) {
            network.setData(data);
        } else {
            const styles = getComputedStyle(details);
            const groups = Object.fromEntries(Object.entries(decisions).map(([name, status]) => {
                const border = styles.getPropertyValue(`--tree-${name}`).trim();
                return [name, { color: { background: status.background, border,
                    highlight: { background: status.background, border: '#ffffff' } } }];
            }));
            network = new vis.Network(canvas, data, {
                physics: false,
                layout: { hierarchical: { enabled: true, direction: 'UD', sortMethod: 'directed',
                    levelSeparation: 105, nodeSpacing: 165, treeSpacing: 170 } },
                groups,
                nodes: { shape: 'box', margin: 9, borderWidth: 2, borderWidthSelected: 3,
                    font: { color: '#e9edf8', size: 14 } },
                edges: { smooth: false, arrows: { to: { enabled: true, scaleFactor: 0.65 } },
                    color: { color: '#889abd', highlight: '#c1d2f1', inherit: false } },
                interaction: { dragNodes: false, dragView: true, zoomView: true, selectConnectedEdges: false }
            });
            network.on('click', ({ nodes: ids }) => {
                if (ids.length) showNode(ids[0]);
                else network.selectNodes([selected], false);
            });
        }
        showNode(visible.has(selected) ? selected : tree.nodes[0].id);
        fit();
    }

    function open() {
        if (!details.open || !result?.tree?.nodes.length) return;
        if (network) redraw();
        else render();
    }

    function setResult(next) {
        closeFullscreen();
        network?.destroy();
        network = null;
        result = next;
        selected = null;
        collapsed.clear();
        parents.clear();
        for (const node of result?.tree?.nodes ?? []) {
            if (node.parentId !== null) parents.add(node.parentId);
        }
        picker.replaceChildren();
        meta.textContent = '';
        for (const field of [...Object.values(fields),completion,reason,unshown]) field.textContent = '';
        branchToggle.hidden = true;
        const hasNodes = Boolean(result?.tree?.nodes.length);
        frame.classList.toggle('hidden', !hasNodes);
        placeholder.classList.toggle('hidden', hasNodes);
        placeholder.textContent = result?.timedOut && result.visited === 0 ?
            'Поиск остановлен до посещения корня. Оптимальность не доказана.' :
            result ? 'Данные дерева недоступны.' : 'Решите задачу, чтобы увидеть дерево.';
        if (!result) details.open = false;
        open();
    }

    details.addEventListener('toggle', open);
    details.querySelector('.tree-find').addEventListener('click', fit);
    picker.addEventListener('change', () => {
        const id = Number(picker.value);
        showNode(id);
        network.focus(id, { scale: Math.max(0.85, network.getScale()), animation: false });
    });
    branchToggle.addEventListener('click', () => {
        if (collapsed.has(selected)) collapsed.delete(selected);
        else collapsed.add(selected);
        render();
    });

    return { setResult, redraw };
}
