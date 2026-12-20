# Optional browser integration test: pip install playwright; install Chromium.
import json,os,shutil,subprocess,sys,time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]

def collect_errors(page):
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    def log_error(message):
        if message.type=='error':
            errors.append((message.text,message.location['url']))
    page.on('console',log_error)
    return errors

def check_hint(page,mobile=False):
    toggle=page.get_by_role('button',name='Подсказка',exact=True)
    panel=page.locator('#matrixHint')
    close=panel.get_by_role('button',name='Закрыть подсказку')
    assert toggle.get_attribute('aria-expanded')=='false'
    assert panel.evaluate('(panel) => panel.inert && panel.getBoundingClientRect().height === 0')
    if mobile:
        toggle.tap()
    else:
        toggle.focus()
        toggle.press('Enter')
    assert toggle.get_attribute('aria-expanded')=='true'
    page.wait_for_function("getComputedStyle(document.querySelector('#matrixHint')).opacity === '1'")
    assert panel.bounding_box()['height']>0
    assert 'Ноль — допустимый вес ребра' in panel.inner_text()
    if mobile:
        assert page.evaluate('document.documentElement.scrollWidth')<=390
        close.tap()
    else:
        page.keyboard.press('Tab')
        assert close.evaluate('(button) => document.activeElement === button')
        page.keyboard.press('Space')
        assert toggle.evaluate('(button) => document.activeElement === button')
    assert toggle.get_attribute('aria-expanded')=='false'
    page.wait_for_function("document.querySelector('#matrixHint').getBoundingClientRect().height === 0")

def open_tree(page,kind='tour'):
    tree=page.locator(f'#{kind}Workspace .search-tree')
    assert tree.get_attribute('open') is None
    assert tree.locator('canvas').count()==0
    tree.get_by_text('Дерево ветвей и границ',exact=True).click()
    tree.locator('canvas').wait_for()
    return tree

def monitor_tree_canvas(page):
    page.evaluate('''() => {
        vis.Network = new Proxy(vis.Network, {
            construct(target, args, newTarget) {
                const network = Reflect.construct(target, args, newTarget);
                if (args[0].classList.contains('tree-canvas')) window.checkedTreeNetwork = network;
                return network;
            }
        });
    }''')

def check_tree_controls(page):
    monitor_tree_canvas(page)
    tree=open_tree(page)
    assert tree.locator('.tree-meta').inner_text().startswith('Записано 9 из 9')
    assert tree.locator('[data-tree-value="arc"]').inner_text()=='Корень'
    assert tree.locator('[data-tree-value="bound"]').inner_text()=='70'
    assert tree.locator('[data-tree-value="split"]').inner_text()=='(1; 2) · 5'
    assert tree.locator('[data-tree-value="upperBound"]').inner_text()=='80'
    tree.get_by_role('button',name='Свернуть дочерние ветви').click()
    assert tree.locator('.tree-node-select option').count()==1
    tree.get_by_role('button',name='Раскрыть дочерние ветви').click()
    assert tree.locator('.tree-node-select option').count()==11
    assert page.evaluate('''() => {
        const net = window.checkedTreeNetwork;
        const nodes = net.getPositions();
        return nodes[1].y < nodes[2].y && nodes[2].y < nodes[3].y &&
            net.getConnectedNodes(5, 'from')[0] === 3 && !net.physics.options.enabled;
    }''')
    canvas=tree.locator('canvas')
    target=page.evaluate('checkedTreeNetwork.canvasToDOM(checkedTreeNetwork.getPositions([5])[5])')
    canvas.click(position=target)
    assert tree.locator('.tree-node-select').input_value()=='5'
    assert tree.locator('.tree-reason').inner_text().startswith('L = U = 80.')
    assert tree.locator('[data-tree-value="visit"]').inner_text()=='5'
    assert tree.locator('[data-tree-value="depth"]').inner_text()=='3'
    canvas.hover(position={'x':40,'y':80})
    initial_scale=page.evaluate('checkedTreeNetwork.getScale()')
    page.mouse.wheel(0,-120)
    page.wait_for_function('scale => checkedTreeNetwork.getScale() > scale',arg=initial_scale)
    canvas_box=canvas.bounding_box()
    start=(canvas_box['x']+40,canvas_box['y']+80)
    initial_view=page.evaluate('checkedTreeNetwork.getViewPosition()')
    drag(page,start,(start[0]+35,start[1]+25))
    assert page.evaluate('checkedTreeNetwork.getViewPosition()')!=initial_view
    tree.get_by_role('button',name='Найти дерево').click()
    assert abs(page.evaluate('checkedTreeNetwork.getScale()')-initial_scale)<0.01
    tree.get_by_role('button',name='На весь экран').click()
    page.wait_for_function('document.fullscreenElement?.classList.contains("tree-frame") || document.querySelector(".tree-frame.fullscreen-fallback")')
    tree.get_by_role('button',name='Выйти из полноэкранного режима').click()
    page.wait_for_function('!document.body.classList.contains("graph-fullscreen-open")')
    tree.locator('summary').click()
    assert not canvas.is_visible()
    tree.locator('summary').click()
    assert tree.locator('.tree-node-select').input_value()=='5'
    page.locator('#mainFullscreenBtn').click()
    page.wait_for_function('document.fullscreenElement?.id === "mainGraphFrame" || document.querySelector("#mainGraphFrame.fullscreen-fallback")')
    page.locator('#mainFullscreenBack').click()
    page.wait_for_function('!document.body.classList.contains("graph-fullscreen-open")')
    return tree

def monitor_playback_timers(page):
    page.evaluate('''() => {
        const set = window.setTimeout;
        const clear = window.clearTimeout;
        const pending = new Map();
        let sequence = -1;
        window.setTimeout = (callback, delay, ...args) => {
            if (![1600, 800, 400, 200].includes(delay)) return set(callback, delay, ...args);
            const id = sequence--;
            pending.set(id, {callback: () => callback(...args), delay});
            return id;
        };
        window.clearTimeout = id => {
            if (id < 0) pending.delete(id);
            else clear(id);
        };
        window.testPlayback = {
            pending: () => [...pending.values()].map(timer => timer.delay),
            tick() {
                const [id, timer] = pending.entries().next().value;
                pending.delete(id);
                timer.callback();
            }
        };
    }''')

def check_playback(page,tree):
    monitor_playback_timers(page)
    original_positions=page.evaluate('checkedTreeNetwork.getPositions()')
    tree.locator('.tree-node-select').select_option('1')
    tree.get_by_role('button',name='Свернуть дочерние ветви').click()
    tree.get_by_role('button',name='Пошаговый режим').click()
    counter=tree.locator('.tree-step-count')
    slider=tree.get_by_role('slider',name='Текущий шаг')
    play=tree.locator('.tree-play')
    assert counter.inner_text()=='Шаг 1 из 11'
    assert tree.get_by_role('button',name='Назад',exact=True).is_disabled()
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.getIds()')==[1]

    scale=page.evaluate('checkedTreeNetwork.getScale()')
    initial_opacity=tree.evaluate('''tree => {
        tree.querySelector('.tree-next').click();
        return checkedTreeNetwork.body.data.nodes.get(2).opacity;
    }''')
    assert 0 < initial_opacity < 1
    assert counter.inner_text()=='Шаг 2 из 11'
    assert tree.locator('[data-tree-value="arc"]').inner_text()=='− (1; 2)'
    assert tree.locator('[data-tree-value="bound"]').inner_text()=='75'
    assert page.evaluate('checkedTreeNetwork.getSelectedNodes()')==[2]
    assert page.evaluate('checkedTreeNetwork.body.data.edges.get(2).label')=='− (1; 2)'
    assert page.evaluate('checkedTreeNetwork.body.data.edges.get(2).color.color')=='#ffd685'
    assert page.evaluate('checkedTreeNetwork.getScale()')==scale
    page.wait_for_function('checkedTreeNetwork.body.data.nodes.get(2).opacity === 1')

    slider.fill('3')
    assert page.evaluate('checkedTreeNetwork.body.data.edges.get(2).color.color')=='#c4a472'
    slider.fill('5')
    assert tree.locator('.tree-reason strong').inner_text()=='L = U = 80.'
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.get(5).label')=='G5'
    assert page.evaluate('checkedTreeNetwork.body.nodes[5].options.shape')=='circle'
    assert page.evaluate('checkedTreeNetwork.body.nodes[5].options.shapeProperties.borderDashes')==[4,3]
    assert page.evaluate('checkedTreeNetwork.body.data.edges.get(4).label')=='+ (1; 2)'
    assert page.evaluate('checkedTreeNetwork.getPositions([1,2,3,4])')=={i:original_positions[i] for i in ('1','2','3','4')}
    tree.get_by_role('button',name='Назад',exact=True).click()
    assert counter.inner_text()=='Шаг 4 из 11'
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.get(5)') is None
    assert page.evaluate('checkedTreeNetwork.body.data.edges.get(5)') is None
    tree.get_by_role('button',name='В конец',exact=True).click()
    assert counter.inner_text()=='Шаг 11 из 11' and play.is_disabled()
    assert page.evaluate('checkedTreeNetwork.getPositions()')==original_positions
    tree.get_by_role('button',name='В начало',exact=True).click()
    assert counter.inner_text()=='Шаг 1 из 11'

    play.click()
    assert play.inner_text()=='Пауза' and page.evaluate('testPlayback.pending()')==[800]
    for value,delay in [('0.5',1600),('2',400),('4',200)]:
        tree.locator('.tree-speed').select_option(value)
        assert page.evaluate('testPlayback.pending()')==[delay]
    page.evaluate('testPlayback.tick()')
    assert counter.inner_text()=='Шаг 2 из 11' and page.evaluate('testPlayback.pending()')==[200]
    play.click()
    assert play.inner_text()=='Запустить' and page.evaluate('testPlayback.pending()')==[]

    play.click()
    slider.fill('10')
    assert page.evaluate('testPlayback.pending()')==[]
    play.click()
    page.evaluate('testPlayback.tick()')
    assert counter.inner_text()=='Шаг 11 из 11' and page.evaluate('testPlayback.pending()')==[]

    tree.get_by_role('button',name='В начало',exact=True).click()
    play.click()
    tree.locator('summary').click()
    page.wait_for_function('testPlayback.pending().length === 0')
    tree.locator('summary').click()
    assert counter.inner_text()=='Шаг 1 из 11'
    play.click()
    tree.get_by_role('button',name='Полное дерево').click()
    assert not slider.is_visible() and page.evaluate('testPlayback.pending()')==[]
    assert tree.locator('.tree-node-select option').count()==11

    tree.get_by_role('button',name='Пошаговый режим').click()
    play.click()
    page.locator('#pathTabBtn').click()
    assert page.evaluate('testPlayback.pending()')==[]
    page.locator('#tourTabBtn').click()
    play.click()
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    assert page.evaluate('testPlayback.pending()')==[]
    tree=open_tree(page)
    assert tree.get_by_role('button',name='Полное дерево').get_attribute('aria-pressed')=='true'
    assert page.locator('#result .cost').inner_text()=='80'

def load_matrix(page,body):
    page.evaluate('''body => {
        const matrix = Array.from({length: 20}, (_, i) => Array.from({length: 20}, (_, j) => body.matrix[i]?.[j] ?? 0));
        localStorage.setItem('tsp.matrix.v3', JSON.stringify(matrix));
        localStorage.setItem('tsp.n.v3', String(body.n));
        localStorage.setItem('tsp.symmetric.v3', String(body.matrix.every((row, i) =>
            row.every((weight, j) => weight === body.matrix[j][i]))));
    }''',body)
    page.reload()

def load_fixture(page,index):
    body=json.loads((ROOT/'tests'/'audit-cases.json').read_text(encoding='utf-8'))[index]['input']
    load_matrix(page,body)
    return body

def check_user_cycle(page):
    load_matrix(page,{'n':3,'matrix':[[0,25,43],[25,0,30],[43,30,0]]})
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    assert page.locator('#result .cost').inner_text()=='98'
    monitor_tree_canvas(page)
    tree=open_tree(page)
    assert tree.locator('[data-tree-value="bound"]').inner_text()=='85'
    assert tree.locator('.tree-meta').inner_text().startswith('Записано 3 из 3 посещённых узлов. Шагов завершения 2.')
    tree.get_by_role('button',name='Пошаговый режим').click()
    next_button=tree.get_by_role('button',name='Далее',exact=True)
    next_button.click()
    assert tree.locator('.tree-reduced-matrix td').count()==4
    assert tree.locator('[data-tree-value="included"]').inner_text()=='(1; 2)'
    next_button.click()
    assert tree.locator('[data-tree-value="arc"]').inner_text()=='+ (2; 3)'
    assert tree.locator('.tree-reduced-matrix td').count()==1
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.get("2.1").group')=='branch'
    next_button.click()
    assert tree.locator('[data-tree-value="arc"]').inner_text()=='+ (3; 1)'
    assert tree.locator('[data-tree-value="status"]').inner_text()=='Оптимальный цикл'
    assert tree.locator('[data-tree-value="path"]').inner_text()=='1 → 2 → 3 → 1'
    assert tree.locator('.tree-completion').inner_text()=='Итоговая стоимость маршрута = 98.'
    assert 'Стоимость по исходной матрице' in tree.locator('.tree-reason').inner_text()
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.get("2.2").group')=='branch'
    next_button.click()
    assert page.evaluate('checkedTreeNetwork.body.nodes[3].options.shapeProperties.borderDashes')==[4,3]

def check_terminal_node(page):
    load_fixture(page,0)
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    tree=open_tree(page)
    tree.get_by_role('combobox',name='Узел дерева').select_option('7.2')
    assert tree.locator('.tree-completion').inner_text()=='Итоговая стоимость маршрута = 16.'
    assert tree.locator('.tree-reason').inner_text().startswith('Стоимость 16 < U = 17.')

def check_six_city_path(page):
    body=load_fixture(page,2)
    page.locator('#pathTabBtn').click()
    for endpoint,city in [('start',body['start']),('end',body['end'])]:
        page.locator(f'#{endpoint}CityTrigger').click()
        page.get_by_role('option',name=f'Город {city+1}',exact=True).click()
    page.locator('#solvePathBtn').click()
    page.wait_for_selector('#path-result .status-badge')
    assert page.locator('#path-result .cost').inner_text()=='9'
    monitor_tree_canvas(page)
    tree=open_tree(page,'path')
    tree.get_by_role('button',name='Пошаговый режим').click()
    slider=tree.get_by_role('slider',name='Текущий шаг')
    slider.fill('11')
    assert tree.locator('[data-tree-value="path"]').inner_text()=='5 → 1 → 3 → 6 → 4 → 2'
    assert tree.locator('[data-tree-value="upperBound"]').inner_text()=='11'
    assert tree.locator('.tree-reason strong').inner_text()=='Стоимость 9 < U = 11.'
    assert 'Верхняя граница обновляется до 9.' in tree.locator('.tree-reason').inner_text()
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.get("9.2").group')=='branch'
    slider.fill('10')
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.get("9.2")') is None
    assert tree.locator('[data-tree-value="upperBound"]').inner_text()=='11'

def check_glass_tour(page):
    load_fixture(page,7)
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    assert page.locator('#result .cost').inner_text()=='97'
    assert page.locator('#result .route-city').count()==7
    assert page.locator('#viewOptimalBtn').get_attribute('aria-pressed')=='true'
    assert page.locator('#result .cost-terms').inner_text().endswith('= 97')
    scale=page.evaluate('network.getScale()')
    page.get_by_role('button',name='Увеличить граф').click()
    assert page.evaluate('network.getScale()')>scale
    page.get_by_role('button',name='Найти граф').click()
    assert abs(page.evaluate('network.getScale()')-scale)<0.01
    monitor_tree_canvas(page)
    tree=open_tree(page)
    assert tree.locator('.tree-node-heading').inner_text()=='G1'
    assert tree.locator('[data-tree-value="bound"]').inner_text()=='95'
    scale=page.evaluate('checkedTreeNetwork.getScale()')
    tree.get_by_role('button',name='Увеличить дерево').click()
    assert page.evaluate('checkedTreeNetwork.getScale()')>scale
    tree.get_by_role('button',name='Найти дерево').click()
    assert abs(page.evaluate('checkedTreeNetwork.getScale()')-scale)<0.01

def check_wide_matrix(page,viewport_width):
    page.wait_for_selector('#matrixScrollHint')
    scroll=page.locator('#matrix-container')
    assert scroll.evaluate('(matrix) => matrix.scrollWidth > matrix.clientWidth')
    assert scroll.evaluate('(matrix) => matrix.scrollHeight > matrix.clientHeight')
    last_cell=scroll.locator('input[data-i="19"][data-j="18"]')
    last_cell.scroll_into_view_if_needed()
    assert scroll.evaluate('(matrix) => matrix.scrollTop > 0 && matrix.scrollLeft > 0')
    assert last_cell.evaluate('''cell => {
        const bounds = cell.getBoundingClientRect();
        const scroll = cell.closest('.matrix-scroll').getBoundingClientRect();
        return bounds.left >= scroll.left && bounds.right <= scroll.right &&
            bounds.top >= scroll.top && bounds.bottom <= scroll.bottom;
    }''')
    assert page.evaluate('document.documentElement.scrollWidth')<=viewport_width

def check_tree_with_independent_data(page,url):
    page.goto(url,wait_until='networkidle')
    monitor_tree_canvas(page)
    page.evaluate('''() => {
        const host = document.createElement('section');
        host.id = 'genericTreeProbe';
        document.querySelector('main').append(host);
        const view = createSearchTree(host, () => () => {}, () => ({
            totalVisited: 2, truncated: false, messages: [], emptyMessage: '',
            nodes: [
                {id: 'root', parentId: null, depth: 0, kind: 'branch', label: 'A', annotation: '10', option: 'A',
                    fields: [['custom', 'Состояние', 'A']], comparison: 'A', explanation: '', completion: ''},
                {id: 'child', parentId: 'root', depth: 1, kind: 'pruned', label: 'B', annotation: '15', option: 'B',
                    transition: 'A → B', fields: [['custom', 'Состояние', 'B']], comparison: 'B', explanation: '', completion: ''}
            ]
        }));
        view.setResult({});
    }''')
    tree=page.locator('#genericTreeProbe .search-tree')
    tree.locator('summary').click()
    tree.get_by_role('button',name='Пошаговый режим').click()
    tree.get_by_role('button',name='Далее',exact=True).click()
    assert tree.locator('.tree-step-count').inner_text()=='Шаг 2 из 2'
    assert tree.locator('[data-tree-value="custom"]').inner_text()=='B'
    assert page.evaluate('checkedTreeNetwork.body.data.edges.get("child").label')=='A → B'
    assert page.evaluate('checkedTreeNetwork.getSelectedNodes()')==['child']

def check_stale_result(page,php_mode):
    page.locator('#demoBtn').click()
    page.evaluate('''phpMode => {
        if (phpMode) {
            const request = window.fetch;
            window.fetch = async (url, options) => {
                window.fetch = request;
                const response = await request(url, {...options, signal: undefined});
                const data = await response.json();
                return new Promise(resolve => {
                    window.deliverPreviousTree = () => {
                        resolve({ok: response.ok, json: async () => data});
                        return new Promise(done => setTimeout(done, 0));
                    };
                });
            };
        } else {
            const Worker = window.Worker;
            window.Worker = class extends Worker {
                constructor(...args) {
                    super(...args);
                    window.Worker = Worker;
                    this.addEventListener('message', event => {
                        if (!event.data.result) return;
                        event.stopImmediatePropagation();
                        window.deliverPreviousTree = () => {
                            this.onmessage(event);
                            super.terminate();
                        };
                    });
                }
                terminate() {}
            };
        }
    }''',php_mode)
    page.locator('#solveBtn').click()
    page.wait_for_function('typeof window.deliverPreviousTree === "function"')
    page.locator('#resetBtn').click()
    page.locator('#confirmResetYes').click()
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    tree=open_tree(page)
    assert tree.locator('.tree-node-select option').count()==7
    page.evaluate('window.deliverPreviousTree()')
    assert page.locator('#result .cost').inner_text()=='0'
    assert tree.locator('.tree-node-select option').count()==7
    assert tree.locator('.tree-reason').inner_text().startswith('L = U = 0.')

def check_limit(page,n=20):
    page.evaluate('''n => {
        const matrix = Array.from({length: 20}, (_, i) =>
            Array.from({length: 20}, (_, j) => Number((i >> 1) !== (j >> 1))));
        localStorage.setItem('tsp.matrix.v3', JSON.stringify(matrix));
        localStorage.setItem('tsp.n.v3', String(n));
    }''',n)
    page.reload()
    page.locator('#solveBtn').click()
    status=page.locator('#result .status-badge')
    status.wait_for(timeout=20000)
    assert page.locator('#result .cost').inner_text()==str(n//2)
    visited=page.locator('.result-meta div').filter(has_text='Посещено узлов').locator('strong')
    assert 300<int(''.join(visited.inner_text().split()))<=1_000_000
    monitor_tree_canvas(page)
    tree=open_tree(page)
    meta=tree.locator('.tree-meta').inner_text()
    assert tree.locator('.tree-node-select option').count()==300
    assert 'Записано 300 из' in meta and 'Достигнут лимит записи дерева' in meta
    full_positions=page.evaluate('checkedTreeNetwork.getPositions()')
    tree.get_by_role('button',name='Пошаговый режим').click()
    assert 'первые 300 посещённых узлов' in tree.locator('.tree-playback-note').inner_text()
    tree.get_by_role('button',name='В конец',exact=True).click()
    assert tree.locator('.tree-step-count').inner_text()=='Шаг 300 из 300'
    assert 'Конец сохранённой последовательности' in tree.locator('.tree-playback-note').inner_text()
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.length')==300
    assert page.evaluate('checkedTreeNetwork.body.data.edges.length')==299
    assert page.evaluate('checkedTreeNetwork.getPositions()')==full_positions
    tree.get_by_role('button',name='Назад',exact=True).click()
    assert page.evaluate('checkedTreeNetwork.body.data.nodes.length')==299
    assert page.evaluate('checkedTreeNetwork.getPositions()')=={k:v for k,v in full_positions.items() if k!='300'}
    if n==10:
        assert status.inner_text()=='Оптимальность доказана'
        assert 'Поиск остановлен' not in meta
        tree.get_by_role('button',name='Цепочка решения').click()
        assert 'Сохранённая цепочка решения' in tree.locator('.tree-meta').inner_text()
        tree.get_by_role('button',name='В конец',exact=True).click()
        assert tree.locator('[data-tree-value="status"]').inner_text()=='Оптимальный цикл'
        assert tree.locator('.tree-completion').inner_text()=='Итоговая стоимость маршрута = 5.'
        tree.get_by_role('button',name='Вернуться к записи поиска').click()
        assert tree.locator('.tree-step-count').inner_text()=='Шаг 1 из 300'
        return
    assert 'оптимальность не доказана' in status.inner_text()
    assert 'Поиск остановлен по лимиту' in meta
    page.locator('#viewAllBtn').click()
    page.get_by_role('button',name='Найденный маршрут',exact=True).click()
    assert page.locator('#mainGraphTitle').inner_text()=='Найденный тур'

def check_legacy_matrix(page):
    page.evaluate('''() => {
        const matrix = Array.from({length: 40}, () => Array(40).fill(0));
        matrix[0][19] = 7.125;
        matrix[0][39] = 12;
        matrix[39][0] = 23;
        localStorage.setItem('tsp.matrix.v3', JSON.stringify(matrix));
        localStorage.setItem('tsp.n.v3', '40');
        localStorage.setItem('tsp.symmetric.v3', 'false');
    }''')
    page.reload()
    dimension=page.locator('#n')
    assert dimension.input_value()==dimension.get_attribute('max')=='20'
    assert page.locator('#nUpBtn').is_disabled()
    assert page.locator('#matrix-container input').count()==400
    assert not page.locator('#symmetric').is_checked()
    assert page.locator('input[data-i="0"][data-j="19"]').input_value()=='7.125'

    dimension.fill('11');dimension.press('Tab')
    assert page.locator('#matrix-container input').count()==121
    dimension.fill('21');dimension.press('Tab')
    assert dimension.input_value()=='20'
    assert page.locator('input[data-i="0"][data-j="19"]').input_value()=='7.125'
    page.locator('#symmetric').check()
    page.reload()
    assert page.locator('input[data-i="19"][data-j="0"]').input_value()=='7.125'
    stored=page.evaluate("JSON.parse(localStorage.getItem('tsp.matrix.v3'))")
    assert len(stored)==40 and stored[0][39]==12 and stored[39][0]==23

    page.locator('#resetBtn').click()
    page.locator('#confirmResetYes').click()
    stored=page.evaluate("JSON.parse(localStorage.getItem('tsp.matrix.v3'))")
    assert len(stored)==20 and all(value==0 for row in stored for value in row)
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    assert page.locator('#result .cost').inner_text()=='0'

def check(page,url):
    errors=collect_errors(page)
    page.goto(url,wait_until='networkidle')
    assert page.locator('#engineLabel').count()==0
    assert 'PHP API' not in page.locator('body').inner_text()
    assert 'Расчёт в браузере' not in page.locator('body').inner_text()
    assert page.locator('h1').inner_text()=='Задача коммивояжёра'
    assert page.locator('header, nav, .back-link, footer').count()==0
    assert page.locator('a[href*="heuristic"], a[href*="calculator-exact"]').count()==0
    assert 'Быстрый метод' not in page.locator('body').inner_text()
    page.wait_for_selector('#graph canvas')
    check_hint(page)
    assert not page.locator('#graphPhysics').is_checked()
    page.locator('#demoBtn').click()
    assert page.locator('#n').input_value()=='4'
    if url.endswith('/docs/'):
        with page.expect_worker():
            page.locator('#solveBtn').click()
    else:
        with page.expect_response(lambda response: response.url.endswith('/api.php') and response.request.method=='POST') as request:
            page.locator('#solveBtn').click()
        assert request.value.ok
    page.wait_for_selector('#result .status-badge',timeout=15000)
    assert 'Оптимальность доказана' in page.locator('#result .status-badge').inner_text()
    assert page.locator('#result .cost').inner_text()=='80'
    assert page.locator('#graph canvas').count()==1
    check_playback(page,check_tree_controls(page))
    page.locator('#tourResultStats .trace summary').click()
    page.wait_for_selector('#tourResultStats .trace[open]')
    page.locator('#tourResultStats .trace summary').click()
    page.locator('#viewAllBtn').click()
    page.get_by_role('button',name='Оптимальный маршрут',exact=True).click()
    page.locator('#pathTabBtn').click()
    page.locator('#solvePathBtn').click()
    page.wait_for_selector('#path-result .status-badge')
    assert page.locator('#path-result .cost').inner_text()=='75'
    page.wait_for_selector('#pathGraph canvas')
    path_tree=open_tree(page,'path')
    assert path_tree.locator('[data-tree-value="bound"]').inner_text()=='70'
    page.locator('#endCityTrigger').click()
    page.get_by_role('option',name='Город 3',exact=True).click()
    assert path_tree.get_attribute('open') is None and path_tree.locator('canvas').count()==0
    page.locator('#tourTabBtn').click()
    page.locator('#symmetric').uncheck()
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    tree=open_tree(page)
    tree.get_by_role('button',name='Пошаговый режим').click()
    tree.locator('.tree-play').click()
    assert page.evaluate('testPlayback.pending()')==[800]
    page.locator('input[data-i="0"][data-j="1"]').fill('11.5')
    assert page.evaluate('testPlayback.pending()')==[]
    assert page.locator('input[data-i="1"][data-j="0"]').input_value()=='10'
    assert page.locator('#result-section').is_hidden()
    assert page.locator('#tourWorkspace .tree-canvas canvas').count()==0
    page.locator('input[data-i="0"][data-j="1"]').fill('-5')
    page.locator('#solveBtn').click()
    assert page.locator('#matrixError').inner_text()
    assert page.locator('input[data-i="0"][data-j="1"]').get_attribute('aria-invalid')=='true'
    page.locator('input[data-i="0"][data-j="1"]').fill('11.5')
    page.reload(wait_until='networkidle')
    assert not page.locator('#symmetric').is_checked()
    assert page.locator('input[data-i="0"][data-j="1"]').input_value()=='11.5'
    page.locator('#n').fill('20');page.locator('#n').press('Enter')
    page.locator('#n').press('Tab')
    assert page.locator('#n').input_value()=='20'
    assert page.locator('#matrix-container input').count()==400
    check_wide_matrix(page,1440)
    page.locator('#randomBtn').click()
    page.evaluate("document.querySelector('#solveBtn').click(); document.querySelector('#cancelBtn').click()")
    assert page.locator('#solveBtn').is_enabled()
    page.locator('#demoBtn').click()
    assert page.locator('#n').input_value()=='4'
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge',timeout=15000)
    assert 'Оптимальность доказана' in page.locator('#result .status-badge').inner_text()
    assert page.locator('#result .cost').inner_text()=='80'
    page.locator('#resetBtn').click()
    page.locator('#confirmResetYes').click()
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    assert page.locator('#result .cost').inner_text()=='0'
    root_tree=open_tree(page)
    assert root_tree.locator('.tree-node-select option').count()==7
    assert root_tree.locator('.tree-reason').inner_text().startswith('L = U = 0.')
    root_tree.get_by_role('button',name='Пошаговый режим').click()
    assert root_tree.locator('.tree-step-count').inner_text()=='Шаг 1 из 7'
    check_legacy_matrix(page)
    check_stale_result(page,php_mode=not url.endswith('/docs/'))
    check_terminal_node(page)
    check_six_city_path(page)
    check_glass_tour(page)
    check_user_cycle(page)
    check_limit(page,n=10)
    check_limit(page)
    assert not errors,errors
    print('OK browser',url)

def check_node_spacing(page,net,count):
    page.wait_for_function(f'() => {net}.physics.stabilized',timeout=6000)
    assert page.evaluate(f'''() => {{
        const nodes = Object.entries({net}.getPositions()).map(([id, position]) => {{
            const box = {net}.getBoundingBox(id);
            return {{...position, radius: (box.right - box.left) / 2}};
        }});
        return nodes.length === {count} && nodes.every((node, i) =>
            nodes.slice(i + 1).every(other => Math.hypot(node.x - other.x, node.y - other.y)
                >= node.radius + other.radius));
    }}'''),f'Overlapping nodes in {net}, n={count}'

def drag(page,start,target):
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*target,steps=15)
    page.mouse.up()

def drag_first_node_onto_third(page):
    canvas=page.locator('#graph canvas')
    canvas.scroll_into_view_if_needed()
    start,target=canvas.evaluate('''canvas => {
        const rect = canvas.getBoundingClientRect();
        const nodes = network.getPositions();
        return [0, 2].map(id => {
            const point = network.canvasToDOM(nodes[id]);
            return [point.x + rect.left, point.y + rect.top];
        });
    }''')
    drag(page,start,target)
    assert page.evaluate('network.getPositions()[0].y')>0

def check_graph_physics(page,url):
    errors=collect_errors(page)
    page.goto(url,wait_until='networkidle')
    physics=page.locator('#graphPhysics')
    static_positions=page.evaluate('network.getPositions()')
    physics.focus()
    physics.press('Space')
    assert physics.is_checked()
    page.wait_for_function('(initial) => JSON.stringify(network.getPositions()) !== JSON.stringify(initial)',
                           arg=static_positions,timeout=5000)
    check_node_spacing(page,'network',4)

    drag_first_node_onto_third(page)
    check_node_spacing(page,'network',4)
    physics.uncheck()
    restored_positions=page.evaluate('network.getPositions()')
    assert restored_positions==static_positions,(restored_positions,static_positions)
    assert not page.evaluate('network.physics.options.enabled')
    drag_first_node_onto_third(page)
    canvas=page.locator('#graph canvas').bounding_box()
    start=(canvas['x']+60,canvas['y']+100)
    view=page.evaluate('network.getViewPosition()')
    drag(page,start,(start[0]+40,start[1]+30))
    assert page.evaluate('network.getViewPosition()')!=view
    scale=page.evaluate('network.getScale()')
    page.mouse.wheel(0,-120)
    page.wait_for_function('scale => network.getScale() > scale',arg=scale,timeout=5000)

    physics.check()
    page.locator('#solveBtn').click()
    page.get_by_role('button',name='Оптимальный маршрут',exact=True).wait_for()
    page.wait_for_function('edgesDS.length === 4')
    check_node_spacing(page,'network',4)
    page.locator('#viewAllBtn').click()
    assert page.evaluate('edgesDS.length')==6
    page.locator('#viewOptimalBtn').click()
    assert page.evaluate('edgesDS.length')==4

    page.locator('#pathTabBtn').click()
    page.locator('#solvePathBtn').click()
    path_physics=page.locator('#pathGraphPhysics')
    path_physics.wait_for()
    assert path_physics.is_checked()
    check_node_spacing(page,'pathNetwork',4)
    path_physics.uncheck()
    page.locator('#tourTabBtn').click()
    assert not physics.is_checked()
    physics.check()

    for count in (11,20):
        page.locator('#n').fill(str(count));page.locator('#n').press('Tab')
        if count==20:
            page.locator('#symmetric').uncheck()
        assert page.locator('#matrix-container input').count()==count**2
        expected_edges=count*(count-1)//(2 if count==11 else 1)
        assert page.evaluate('edgesDS.length')==expected_edges
        check_node_spacing(page,'network',count)
    assert not errors,errors
    print('OK graph physics: 4, 11 and 20 cities, drag, route and both task tabs')

def main():
    web=subprocess.Popen([sys.executable,'-m','http.server','8713','--bind','127.0.0.1','--directory',str(ROOT)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    php=os.environ.get('PHP_BIN','php')
    php_proc=subprocess.Popen([php,'-n','-S','127.0.0.1:8714','-t',str(ROOT)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.5)
        with sync_playwright() as p:
            chromium=os.environ.get('CHROMIUM_BIN') or shutil.which('chromium')
            browser=p.chromium.launch(executable_path=chromium,args=['--disable-dev-shm-usage'])
            for url in ['http://127.0.0.1:8713/docs/','http://127.0.0.1:8714/']:
                page=browser.new_page(viewport={'width':1440,'height':1000})
                check(page,url);page.close()
            page=browser.new_page(viewport={'width':1440,'height':1000})
            check_graph_physics(page,'http://127.0.0.1:8713/docs/')
            check_tree_with_independent_data(page,'http://127.0.0.1:8713/docs/')
            page.close()
            for url in ['http://127.0.0.1:8713/docs/','http://127.0.0.1:8714/']:
                page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,device_scale_factor=1,has_touch=True)
                errors=collect_errors(page)
                page.goto(url,wait_until='networkidle')
                page.locator('#graph canvas').wait_for()
                page.locator('#solveBtn').click()
                page.wait_for_selector('#result .status-badge')
                assert page.evaluate('document.documentElement.scrollWidth')<=390
                assert page.locator('header, nav, .back-link, footer').count()==0
                assert page.locator('#result .cost').inner_text()=='80'
                monitor_tree_canvas(page)
                mobile_tree=open_tree(page)
                assert mobile_tree.locator('.tree-canvas').bounding_box()['width']<=390
                mobile_tree.get_by_role('combobox',name='Узел дерева').select_option('5')
                assert mobile_tree.locator('.tree-reason').inner_text().startswith('L = U = 80.')
                mobile_tree.locator('.tree-frame').evaluate('(frame) => { frame.requestFullscreen = undefined; }')
                mobile_tree.get_by_role('button',name='На весь экран').tap()
                assert mobile_tree.locator('.fullscreen-fallback').is_visible()
                mobile_tree.get_by_role('button',name='Пошаговый режим').tap()
                mobile_tree.locator('.tree-speed').select_option('4')
                mobile_tree.locator('.tree-play').tap()
                page.wait_for_function('document.querySelector(".fullscreen-fallback .tree-step-range").valueAsNumber > 1')
                assert mobile_tree.locator('.tree-play').inner_text()=='Пауза'
                mobile_tree.locator('.tree-play').tap()
                assert mobile_tree.locator('.tree-play').inner_text()=='Запустить'
                mobile_tree.locator('.tree-step-range').fill('4')
                page.wait_for_function('''() => {
                    const net = checkedTreeNetwork;
                    const width = document.querySelector('.fullscreen-fallback .tree-canvas').clientWidth;
                    return Object.values(net.getPositions([1, 4])).every(position => {
                        const {x} = net.canvasToDOM(position);
                        return x >= 24 && x <= width - 24;
                    });
                }''',timeout=5000)
                mobile_tree.get_by_role('button',name='Выйти из полноэкранного режима').tap()
                assert mobile_tree.locator('.fullscreen-fallback').count()==0
                page.locator('#n').fill('20');page.locator('#n').press('Tab')
                assert page.locator('#matrix-container input').count()==400
                assert mobile_tree.locator('canvas').count()==0
                check_wide_matrix(page,390)
                check_hint(page,mobile=True)
                assert page.evaluate('document.documentElement.scrollWidth')<=390
                assert not errors,errors
                print('OK mobile',url)
                page.close()
            browser.close()
    finally:
        php_proc.terminate();web.terminate();php_proc.wait();web.wait()
if __name__=='__main__':main()
