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
    assert tree.locator('.tree-meta').inner_text().startswith('Записано 10 из 10')
    assert tree.locator('[data-tree-value="path"]').inner_text()=='1'
    assert tree.locator('[data-tree-value="bound"]').inner_text()=='55'
    assert tree.locator('[data-tree-value="upperBound"]').inner_text()=='80'
    tree.get_by_role('button',name='Свернуть дочерние ветви').click()
    assert tree.locator('select option').count()==1
    tree.get_by_role('button',name='Раскрыть дочерние ветви').click()
    assert tree.locator('select option').count()==10
    assert page.evaluate('''() => {
        const net = window.checkedTreeNetwork;
        const nodes = net.getPositions();
        return nodes[1].y < nodes[2].y && nodes[2].y < nodes[4].y &&
            net.getConnectedNodes(4, 'from')[0] === 2 && !net.physics.options.enabled;
    }''')
    canvas=tree.locator('canvas')
    target=page.evaluate('checkedTreeNetwork.canvasToDOM(checkedTreeNetwork.getPositions([4])[4])')
    canvas.click(position=target)
    assert tree.locator('select').input_value()=='4'
    assert tree.locator('.tree-reason').inner_text().startswith('L = 95 ≥ U = 80.')
    assert tree.locator('[data-tree-value="visit"]').inner_text()=='4'
    assert tree.locator('[data-tree-value="depth"]').inner_text()=='2'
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
    assert tree.locator('select').input_value()=='4'
    page.locator('#mainFullscreenBtn').click()
    page.wait_for_function('document.fullscreenElement?.id === "mainGraphFrame" || document.querySelector("#mainGraphFrame.fullscreen-fallback")')
    page.locator('#mainFullscreenBack').click()
    page.wait_for_function('!document.body.classList.contains("graph-fullscreen-open")')

def check_terminal_node(page):
    body=json.loads((ROOT/'tests'/'audit-cases.json').read_text(encoding='utf-8'))[0]['input']
    page.evaluate('''body => {
        const matrix = Array.from({length: 20}, (_, i) => Array.from({length: 20}, (_, j) => body.matrix[i]?.[j] ?? 0));
        localStorage.setItem('tsp.matrix.v3', JSON.stringify(matrix));
        localStorage.setItem('tsp.n.v3', String(body.n));
    }''',body)
    page.reload()
    page.locator('#solveBtn').click()
    page.wait_for_selector('#result .status-badge')
    tree=open_tree(page)
    tree.get_by_role('combobox',name='Узел дерева').select_option('9')
    assert tree.locator('.tree-completion').inner_text()=='Возврат 3 → 1 стоит 5. Итоговая стоимость тура = 11 + 5 = 16.'
    assert tree.locator('.tree-reason').inner_text().startswith('Стоимость 16 < U = 17.')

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
    assert tree.locator('select option').count()==1
    page.evaluate('window.deliverPreviousTree()')
    assert page.locator('#result .cost').inner_text()=='0'
    assert tree.locator('select option').count()==1
    assert tree.locator('.tree-reason').inner_text().startswith('L = 0 ≥ U = 0.')

def check_limit(page,n=11):
    page.evaluate('''n => {
        const matrix = Array.from({length: 20}, (_, i) =>
            Array.from({length: 20}, (_, j) => Number((i < 2) !== (j < 2))));
        localStorage.setItem('tsp.matrix.v3', JSON.stringify(matrix));
        localStorage.setItem('tsp.n.v3', String(n));
    }''',n)
    page.reload()
    page.locator('#solveBtn').click()
    status=page.locator('#result .status-badge')
    status.wait_for(timeout=15000)
    assert page.locator('#result .cost').inner_text()=='2'
    visited=page.locator('.result-meta div').filter(has_text='Посещено узлов').locator('strong')
    assert ''.join(visited.inner_text().split())==('1000000' if n==11 else '497')
    tree=open_tree(page)
    meta=tree.locator('.tree-meta').inner_text()
    assert tree.locator('select option').count()==300
    assert 'Записано 300 из' in meta and 'Достигнут лимит записи дерева' in meta
    assert 'Дочерних ветвей вне записи' in tree.locator('.tree-unshown').inner_text()
    if n==7:
        assert status.inner_text()=='Оптимальность доказана'
        assert 'Поиск остановлен' not in meta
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
    check_tree_controls(page)
    page.locator('#result details summary').click()
    page.wait_for_selector('#result details[open]')
    page.locator('#result details summary').click()
    page.locator('#viewAllBtn').click()
    page.get_by_role('button',name='Оптимальный маршрут',exact=True).click()
    page.locator('#pathTabBtn').click()
    page.locator('#solvePathBtn').click()
    page.wait_for_selector('#path-result .status-badge')
    assert page.locator('#path-result .cost').inner_text()=='75'
    page.wait_for_selector('#pathGraph canvas')
    path_tree=open_tree(page,'path')
    assert path_tree.locator('[data-tree-value="bound"]').inner_text()=='65'
    page.locator('#endCityTrigger').click()
    page.get_by_role('option',name='Город 3',exact=True).click()
    assert path_tree.get_attribute('open') is None and path_tree.locator('canvas').count()==0
    page.locator('#tourTabBtn').click()
    page.locator('#symmetric').uncheck()
    page.locator('input[data-i="0"][data-j="1"]').fill('11.5')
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
    assert root_tree.locator('select option').count()==1
    assert root_tree.locator('.tree-reason').inner_text().startswith('L = 0 ≥ U = 0.')
    check_legacy_matrix(page)
    check_stale_result(page,php_mode=not url.endswith('/docs/'))
    check_terminal_node(page)
    check_limit(page,n=7)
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
            page.close()
            page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,device_scale_factor=1,has_touch=True)
            errors=collect_errors(page)
            page.goto('http://127.0.0.1:8713/docs/',wait_until='networkidle')
            page.locator('#graph canvas').wait_for()
            page.locator('#solveBtn').click()
            page.wait_for_selector('#result .status-badge')
            assert page.evaluate('document.documentElement.scrollWidth')<=390
            assert page.locator('header, nav, .back-link, footer').count()==0
            assert page.locator('#result .cost').inner_text()=='80'
            mobile_tree=open_tree(page)
            assert mobile_tree.locator('.tree-canvas').bounding_box()['width']<=390
            mobile_tree.get_by_role('combobox',name='Узел дерева').select_option('4')
            assert mobile_tree.locator('.tree-reason').inner_text().startswith('L = 95 ≥ U = 80.')
            mobile_tree.locator('.tree-frame').evaluate('(frame) => { frame.requestFullscreen = undefined; }')
            mobile_tree.get_by_role('button',name='На весь экран').tap()
            assert mobile_tree.locator('.fullscreen-fallback').is_visible()
            mobile_tree.get_by_role('button',name='Выйти из полноэкранного режима').tap()
            assert mobile_tree.locator('.fullscreen-fallback').count()==0
            page.locator('#n').fill('20');page.locator('#n').press('Tab')
            assert page.locator('#matrix-container input').count()==400
            assert mobile_tree.locator('canvas').count()==0
            check_hint(page,mobile=True)
            assert page.evaluate('document.documentElement.scrollWidth')<=390
            assert not errors,errors
            print('OK mobile')
            browser.close()
    finally:
        php_proc.terminate();web.terminate();php_proc.wait();web.wait()
if __name__=='__main__':main()
