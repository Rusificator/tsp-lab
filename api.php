<?php
declare(strict_types=1);
// JSON API for the optional PHP version. Start with php -S 127.0.0.1:8000.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
function respond(array $body, int $status = 200): never {
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    respond(['error'=>'Используйте запрос POST.'], 405);
}
try {
    $raw = file_get_contents('php://input', false, null, 0, 131073);
    if ($raw === false || strlen($raw) > 131072) respond(['error'=>'Слишком большой запрос.'], 413);
    $p = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    if (!is_array($p)) throw new InvalidArgumentException('Требуется объект JSON.');
    $n = $p['n'] ?? null;
    $mode = $p['mode'] ?? 'tour';
    $matrix = $p['matrix'] ?? null;
    if (!is_int($n) || $n < 3 || $n > 20) throw new InvalidArgumentException('Размерность должна быть целым числом от 3 до 20.');
    if (!in_array($mode, ['tour','path'], true) || (array_key_exists('method',$p) && $p['method'] !== 'exact'))
        throw new InvalidArgumentException('Неизвестный режим или метод.');
    if (!is_array($matrix) || !array_is_list($matrix) || count($matrix) !== $n)
        throw new InvalidArgumentException('Требуется матрица N×N.');
    $w = [];
    foreach ($matrix as $i => $row) {
        if (!is_array($row) || !array_is_list($row) || count($row) !== $n)
            throw new InvalidArgumentException('Требуется матрица N×N.');
        foreach ($row as $j => $v) {
            if ((!is_int($v) && !is_float($v)) || !is_finite((float)$v) || $v < 0 || $v > 1e9 ||
                abs($v*1000-round($v*1000)) > max(1e-7, PHP_FLOAT_EPSILON*$v*1000))
                throw new InvalidArgumentException('Введите числа от 0 до 10⁹, не более 3 знаков после точки.');
            if ($i === $j && $v != 0) throw new InvalidArgumentException('Диагональ должна быть нулевой.');
            $w[$i][$j] = (int)round($v*1000);
        }
    }
    $tour = $mode === 'tour';
    $start = $tour ? 0 : ($p['start'] ?? null);
    $end = $tour ? 0 : ($p['end'] ?? null);
    if (!is_int($start) || !is_int($end) || $start < 0 || $end < 0 ||
        $start >= $n || $end >= $n || (!$tour && $start === $end))
        throw new InvalidArgumentException('Для открытого пути выберите два разных города.');
    respond(solve($w,$start,$end,$tour,($p['collectTree'] ?? true) !== false));
} catch (JsonException | InvalidArgumentException $e) {
    respond(['error'=>$e instanceof JsonException?'Некорректный JSON.':$e->getMessage()], 400);
} catch (Throwable $e) {
    error_log((string)$e);
    respond(['error'=>'Внутренняя ошибка расчёта.'], 500);
}

function routeCost(array $w, array $path): int {
    $sum = 0;
    for ($k=1;$k<count($path);$k++) $sum += $w[$path[$k-1]][$path[$k]];
    return $sum;
}
function nearest(array $w, int $start, int $end, bool $tour): array {
    $n=count($w); $path=[$start]; $used=array_fill(0,$n,false); $used[$start]=true;
    if (!$tour) $used[$end]=true;
    $length=$tour?$n:$n-1;
    while (count($path)<$length) {
        $current=$path[count($path)-1]; $next=-1;
        for ($j=0;$j<$n;$j++)
            if (!$used[$j] && ($next===-1 || $w[$current][$j]<$w[$current][$next])) $next=$j;
        $path[]=$next; $used[$next]=true;
    }
    $path[]=$tour?$start:$end;
    return $path;
}
// Feasible initial route sets the upper bound; never used as a standalone solver.
function initialRoute(array $w,int $start,int $end,bool $tour): array {
    $path=nearest($w,$start,$end,$tour); $cost=routeCost($w,$path);
    if ($tour) {
        for ($first=1;$first<count($w);$first++) {
            $p=nearest($w,$first,$first,true); array_pop($p);
            $idx=array_search($start,$p,true);
            $p=array_merge(array_slice($p,$idx),array_slice($p,0,$idx),[$start]);
            $c=routeCost($w,$p);
            if ($c<$cost) { $path=$p; $cost=$c; }
        }
    }
    // 2-opt with full directed route cost. Never reverse fixed endpoints.
    for ($pass=0;$pass<24;$pass++) {
        $best=$cost; $next=null; $length=count($path);
        for ($i=1;$i<$length-2;$i++) for ($j=$i+1;$j<$length-1;$j++) {
            $p=array_merge(array_slice($path,0,$i),array_reverse(array_slice($path,$i,$j-$i+1)),array_slice($path,$j+1));
            $c=routeCost($w,$p); if ($c<$best) { $next=$p; $best=$c; }
        }
        if ($next===null) break;
        $path=$next; $cost=$best;
    }
    return ['path'=>$path,'cost'=>$cost];
}
function solve(array $w,int $start,int $end,bool $tour,bool $collectTree = true): array {
    $began=microtime(true); $deadline=$began+10.0; $n=count($w);
    $best=initialRoute($w,$start,$end,$tour); $initialCost=$best['cost'];
    $path=[$start]; $used=array_fill(0,$n,false); $used[$start]=true;
    $visited=0; $pruned=0; $improved=0; $stopped=false; $trace=[]; $order=[];
    $traceLimit=16; $treeLimit=$collectTree ? 300 : 0; $treeNodes=[];
    $recordLimit=max($traceLimit,$treeLimit);
    $decisionReasons=[
        'branch'=>'lower-bound-below-upper-bound',
        'pruned'=>'lower-bound-at-least-upper-bound',
        'improved'=>'complete-cost-below-upper-bound',
        'completed'=>'complete-cost-at-least-upper-bound',
    ];
    for ($i=0;$i<$n;$i++) {
        $order[$i]=range(0,$n-1);
        usort($order[$i],fn($a,$b)=>($w[$i][$a]<=>$w[$i][$b])?:($a<=>$b));
    }
    $lowerBound=function (int $current,int $cost,int $remaining) use ($n,$w,$order,$tour,$start,$end,&$used): int {
        $lb=$cost;
        for ($i=0;$i<$n;$i++) {
            if ($i!==$current && ($used[$i] || (!$tour && $i===$end))) continue;
            $min=PHP_INT_MAX;
            foreach ($order[$i] as $j) {
                if ($i===$j) continue;
                if ((!$used[$j] && !($i===$current && !$tour && $j===$end && $remaining>1)) ||
                    ($tour && $i!==$current && $j===$start)) { $min=$w[$i][$j]; break; }
            }
            // A valid partial route in a complete graph always has an admissible outgoing arc.
            $lb += $min;
        }
        return $lb;
    };
    $rootBound=$lowerBound($start,0,$n-1);
    $recordVisit=function (int $id,?int $parentId,int $cost,int $bound,int $upperBound,string $decision,?int $returnCost=null) use ($n,$tour,$traceLimit,$treeLimit,$decisionReasons,&$trace,&$treeNodes,&$path): void {
        $prefix=['path'=>$path,'cost'=>$cost/1000,'bound'=>$bound/1000];
        if ($id <= $traceLimit) {
            $traceDecision=['branch'=>'branch','pruned'=>'prune','improved'=>'improve','completed'=>'prune'];
            $trace[]=$prefix+['decision'=>$traceDecision[$decision]];
        }
        if ($id > $treeLimit) return;

        $remaining=$n-count($path);
        if ($parentId !== null) $treeNodes[$parentId-1]['unshownChildren']--;
        $treeNodes[]=[
            'id'=>$id,'parentId'=>$parentId,'depth'=>count($path)-1,'visit'=>$id,
            'upperBound'=>$upperBound/1000,'decision'=>$decision,'reason'=>$decisionReasons[$decision],
            'totalCost'=>$remaining === 0 ? $bound/1000 : null,
            'returnCost'=>$returnCost === null ? null : $returnCost/1000,
            'unshownChildren'=>$decision === 'branch' ? $remaining - (int)(!$tour && $remaining > 1) : 0,
        ]+$prefix;
    };
    $search=function (int $current,int $cost,?int $parentId=null) use (&$search,$n,$w,$order,$tour,$start,$end,$deadline,$lowerBound,$recordVisit,$recordLimit,&$visited,&$pruned,&$improved,&$stopped,&$best,&$path,&$used): void {
        if ($stopped) return;
        if ($visited>=1_000_000 || microtime(true)>=$deadline) { $stopped=true; return; }
        $id=++$visited;
        $remaining=$n-count($path);
        if ($remaining===0) {
            $returnCost=$tour ? $w[$current][$start] : null;
            $total=$cost+($returnCost ?? 0);
            $upperBound=$best['cost'];
            $improves=$total<$upperBound;
            if ($improves) {
                $best=['cost'=>$total,'path'=>$tour?array_merge($path,[$start]):$path]; $improved++;
            }
            if ($id <= $recordLimit) $recordVisit($id,$parentId,$cost,$total,$upperBound,$improves?'improved':'completed',$returnCost);
            return;
        }
        $bound=$lowerBound($current,$cost,$remaining);
        if ($bound>=$best['cost']) {
            $pruned++;
            if ($id <= $recordLimit) $recordVisit($id,$parentId,$cost,$bound,$best['cost'],'pruned');
            return;
        }
        if ($id <= $recordLimit) $recordVisit($id,$parentId,$cost,$bound,$best['cost'],'branch');
        foreach ($order[$current] as $j) {
            if ($used[$j] || (!$tour && $j===$end && $remaining>1)) continue;
            $used[$j]=true; $path[]=$j;
            $search($j,$cost+$w[$current][$j],$id);
            array_pop($path); $used[$j]=false;
            if ($stopped) break;
        }
    };
    $search($start,0);
    return ['path'=>$best['path'],'cost'=>$best['cost']/1000,'n'=>$n,
        'mode'=>$tour?'tour':'path','method'=>'exact','time'=>microtime(true)-$began,
        'isOptimal'=>!$stopped,'timedOut'=>$stopped,
        'rootBound'=>$rootBound/1000,'initialCost'=>$initialCost/1000,
        'visited'=>$visited,'pruned'=>$pruned,'improved'=>$improved,'trace'=>$trace,
        'tree'=>$collectTree ? [
            'nodes'=>$treeNodes,'displayedNodes'=>count($treeNodes),'totalVisited'=>$visited,'truncated'=>count($treeNodes)<$visited,
        ] : null];
}
