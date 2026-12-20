'use strict';

function littleArcLabel(arc) {
    return arc ? `${arc.choice === 'include' ? '+' : '−'} (${arc.from + 1}; ${arc.to + 1})` : 'Корень';
}

// Adapt subproblems produced by Little's algorithm to the generic tree player.
function presentLittleSearchTree(result) {
    const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
    const tree = result?.tree;
    const records = tree?.nodes ?? [];
    const number = value => value === null ? '∞' : format.format(value);
    const routeText = path => path.map(city => city + 1).join(' → ');
    const statuses = {
        branch: 'Ветвление',
        pruned: 'Отсечение по нижней границе',
        infeasible: 'Подмножество пусто',
        forced: 'Однозначное продолжение',
        improved: 'Полный маршрут с улучшением',
        completed: 'Полный маршрут без улучшения'
    };

    function explain(node, bound, upper) {
        switch (node.reason) {
            case 'lower-bound-below-upper-bound':
                return [`L = ${bound} < U = ${upper}.`,
                    'Подмножество может содержать лучший маршрут. Поиск ветвится по нулю с максимальным штрафом.'];
            case 'lower-bound-at-least-upper-bound':
                return [`L = ${bound} ≥ U = ${upper}.`, 'Ни одно продолжение не даст меньшую стоимость, поэтому ветвь отсекается.'];
            case 'incumbent-branch-at-equal-bound':
                return [`L = U = ${upper}.`, 'В этой ветви находится известный допустимый маршрут. Продолжаем поиск до его явного построения.'];
            case 'equal-bound-outside-incumbent':
                return [`L = U = ${upper}.`, 'Ветвь не может улучшить оценку. Для построения цикла продолжается ветвь, содержащая известный маршрут.'];
            case 'unique-remaining-assignment':
                return [`L = ${bound}.`, 'В оставшейся матрице есть ровно одно допустимое назначение. Его дуги включаются последовательно.'];
            case 'empty-row-or-column':
                return ['L = ∞.', 'В активной строке или столбце нет допустимых дуг. Подмножество отсекается.'];
            case 'complete-cost-below-upper-bound':
                return [`Стоимость ${bound} < U = ${upper}.`, `Верхняя граница обновляется до ${bound}.`];
            case 'complete-cost-at-least-upper-bound':
                return [`Стоимость ${bound} = U = ${upper}.`, 'Последняя однозначно определённая дуга завершает маршрут.'];
        }
    }

    const messages = [];
    if (result?.timedOut) messages.push('Поиск остановлен по лимиту. Оптимальность не доказана.');
    if (result?.isOptimal && !result.improved) {
        messages.push(`Поиск подтвердил начальную верхнюю границу U = ${format.format(result.initialCost)}.`);
    }

    function presentNode(node) {
            const transition = littleArcLabel(node.arc);
            const bound = number(node.bound);
            const upper = number(node.upperBound);
            const [comparison, detail] = explain(node, bound, upper);
            const optimal = Boolean(node.path && result.isOptimal);
            const caption = optimal ? (result.mode === 'tour' ? 'Оптимальный цикл' : 'Оптимальный путь') : '';
            const explanation = optimal ? `${detail} Стоимость по исходной матрице равна нижней оценке подмножества. Остальные подмножества исключены по границам или недопустимости.` : detail;
            const label = `G${node.id}`;
            const fields = [
                ['arc', 'Переход', transition],
                ['bound', 'Нижняя граница L', bound],
                ['upperBound', 'Верхняя граница U до решения', upper],
                ['depth', 'Глубина', node.depth],
                ['visit', 'Номер посещения', node.visit ?? 'Шаг завершения'],
                ['status', 'Статус узла', caption || statuses[node.decision]]
            ];
            if (node.bound !== null) {
                const reduction = `${number(node.baseBound)} + ${number(node.rowReduction)} + ${number(node.columnReduction)} = ${bound}`;
                fields.push(['reduction', 'L до редукции + строки + столбцы', reduction]);
            }
            if (node.split) {
                const {from,to,penalty,includeBound,excludeBound} = node.split;
                fields.push(['split', 'Дуга и штраф', `(${from + 1}; ${to + 1}) · ${number(penalty)}`],
                    ['children', 'Оценки включения и исключения', `${number(includeBound)} / ${number(excludeBound)}`]);
            }
            if (node.path) fields.push(['path', 'Полный маршрут', routeText(node.path)]);
            if (node.included) fields.push(['included', 'Включённые дуги', node.included.map(({from,to,virtual})=>
                `(${from+1}; ${to+1})${virtual?' служебная':''}`).join(', ') || '—']);
            const matrix = node.reduced ? {
                rows:node.reduced.rows.map(city=>city+1),cols:node.reduced.cols.map(city=>city+1),
                values:node.reduced.values.map(number)
            } : null;
            const cutoff = node.decision === 'pruned' || node.decision === 'infeasible';
            return {
                id: node.id, parentId: node.parentId, depth: node.depth, visit: node.visit,
                kind: cutoff ? 'pruned' : 'branch', unshownChildren: node.unshownChildren,
                label, annotation: `L = ${bound}`, option: `${label} · ${transition}`, caption,
                transition, arcChoice: node.arc?.choice, fields, comparison, explanation, matrix,
                completion: node.path ? `Итоговая стоимость маршрута = ${number(node.totalCost)}.` : ''
            };
    }
    return {
        totalVisited: tree?.totalVisited ?? 0,
        recordedVisits: tree?.recordedVisits ?? 0,
        truncated: Boolean(tree?.truncated),
        messages,
        emptyMessage: result?.timedOut && result.visited === 0 ?
            'Поиск остановлен до посещения корня. Оптимальность не доказана.' :
            result ? 'Данные дерева недоступны.' : 'Решите задачу, чтобы увидеть дерево.',
        nodes: records.map(presentNode),
        solutionNodes: (tree?.solutionChain ?? []).map(presentNode)
    };
}
