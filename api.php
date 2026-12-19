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
// Negative entries mark forbidden arcs. Active rows and columns are kept in city order.
function reduceMatrix(array $state): array {
    $matrix=$state['matrix']; $size=count($state['rows']);
    $totals=[0,0];
    for ($axis=0;$axis<2;$axis++) {
        $stride=$axis===0?1:$size;
        for ($i=0;$i<$size;$i++) {
            $start=$axis===0?$i*$size:$i;
            $min=PHP_INT_MAX;
            for ($k=0,$index=$start;$k<$size;$k++,$index+=$stride) {
                $value=$matrix[$index];
                if ($value>=0 && $value<$min) $min=$value;
            }
            if ($min===PHP_INT_MAX) {
                $state['bound']=$state['rowReduction']=$state['columnReduction']=null;
                return $state;
            }
            $totals[$axis]+=$min;
            if ($min) for ($k=0,$index=$start;$k<$size;$k++,$index+=$stride) {
                if ($matrix[$index]>=0) $matrix[$index]-=$min;
            }
        }
    }
    $state['matrix']=$matrix;
    [$state['rowReduction'],$state['columnReduction']]=$totals;
    $state['bound']=$state['baseBound']+$totals[0]+$totals[1];
    return $state;
}

function chooseZero(array $matrix,int $size): array {
    $choice=null; $bestPenalty=-1;
    for ($i=0;$i<$size;$i++) for ($j=0;$j<$size;$j++) {
        if ($matrix[$i*$size+$j]!==0) continue;
        $rowMin=PHP_INT_MAX; $colMin=PHP_INT_MAX;
        for ($k=0;$k<$size;$k++) {
            $rowValue=$matrix[$i*$size+$k]; $colValue=$matrix[$k*$size+$j];
            if ($k!==$j && $rowValue>=0 && $rowValue<$rowMin) $rowMin=$rowValue;
            if ($k!==$i && $colValue>=0 && $colValue<$colMin) $colMin=$colValue;
        }
        $penalty=$rowMin===PHP_INT_MAX || $colMin===PHP_INT_MAX ? PHP_INT_MAX : $rowMin+$colMin;
        if ($penalty>$bestPenalty) { $choice=[$i,$j,$penalty===PHP_INT_MAX?null:$penalty]; $bestPenalty=$penalty; }
        if ($bestPenalty===PHP_INT_MAX) return $choice;
    }
    return $choice;
}

function includeArc(array $state,int $i,int $j): array {
    $rows=$state['rows']; $cols=$state['cols']; $size=count($rows);
    $from=$rows[$i]; $to=$cols[$j];
    array_splice($rows,$i,1); array_splice($cols,$j,1);
    $next=$state['next']; $prev=$state['prev'];
    $next[$from]=$to; $prev[$to]=$from;
    $matrix=[];
    for ($r=0;$r<$size;$r++) if ($r!==$i) {
        for ($c=0;$c<$size;$c++) if ($c!==$j) $matrix[]=$state['matrix'][$r*$size+$c];
    }
    if (count($rows)>1) {
        $head=$from; $tail=$to;
        while ($prev[$head]!==-1) $head=$prev[$head];
        while ($next[$tail]!==-1) $tail=$next[$tail];
        $matrix[array_search($tail,$rows,true)*count($cols)+array_search($head,$cols,true)]=-1;
    }
    return ['rows'=>$rows,'cols'=>$cols,'matrix'=>$matrix,'next'=>$next,'prev'=>$prev];
}

function restrictArc(array $state,int $i,int $j,bool $include): array {
    if ($include) return reduceMatrix(includeArc($state,$i,$j)+['baseBound'=>$state['bound']]);
    $state['matrix'][$i*count($state['rows'])+$j]=-1;
    $state['baseBound']=$state['bound'];
    return reduceMatrix($state);
}

function forcedColumn(array $state): ?int {
    $n=count($state['rows']); $m=$state['matrix'];
    if ($n===1) return $m[0]>=0?0:null;
    if ($n!==2) return null;
    $diagonal=$m[0]>=0 && $m[3]>=0;
    $cross=$m[1]>=0 && $m[2]>=0;
    return $diagonal===$cross?null:($diagonal?0:1);
}

function restoreMatrix(array $root,string $history,?callable $beforeStep=null): array {
    $state=$root;
    for ($i=0;$i<strlen($history);$i+=3) {
        $from=ord($history[$i]); $to=ord($history[$i+1]); $include=$history[$i+2]==="\x00";
        if ($beforeStep!==null) $beforeStep($state,['from'=>$from,'to'=>$to,'choice'=>$include?'include':'exclude']);
        $row=array_search($from,$state['rows'],true);
        $col=array_search($to,$state['cols'],true);
        $state=restrictArc($state,$row,$col,$include);
    }
    return $state;
}

function enqueueState(SplPriorityQueue $queue,array $state,int $upperBound): void {
    $bound=$state['bound'];
    $discard=$bound===null || $bound>$upperBound || ($bound===$upperBound && !$state['compatible']);
    if ($discard || $queue->count()>=1024) {
        unset($state['matrix'],$state['rows'],$state['cols'],$state['next'],$state['prev']);
        if ($discard) $state['history']=$state['visits']='';
    } else {
        // Keep pending matrices compact on PHP hosts with a memory limit.
        $state['matrix']=pack('q*',...$state['matrix']);
    }
    $queue->insert($state,[-($bound ?? PHP_INT_MAX),-$state['order']]);
}

function solve(array $w,int $start,int $end,bool $tour,bool $collectTree = true): array {
    $began=hrtime(true); $deadline=$began+10_000_000_000; $n=count($w);
    $best=initialRoute($w,$start,$end,$tour); $initialCost=$best['cost'];
    $visited=0; $pruned=0; $improved=0; $order=0; $forcedSteps=0;
    $witness=null; $interrupted=false;
    $trace=[]; $treeNodes=[]; $traceLimit=16; $treeLimit=$collectTree?300:0;
    $recordLimit=max($traceLimit,$treeLimit);
    $reasons=[
        'branch'=>'lower-bound-below-upper-bound',
        'pruned'=>'lower-bound-at-least-upper-bound',
        'equalBranch'=>'incumbent-branch-at-equal-bound',
        'otherBranch'=>'equal-bound-outside-incumbent',
        'forced'=>'unique-remaining-assignment',
        'infeasible'=>'empty-row-or-column',
        'improved'=>'complete-cost-below-upper-bound',
        'completed'=>'complete-cost-at-least-upper-bound',
    ];
    $cities=range(0,$n-1);
    $rows=array_values(array_filter($cities,fn($i)=>$tour || $i!==$end));
    $cols=array_values(array_filter($cities,fn($j)=>$tour || $j!==$start));
    $next=$prev=array_fill(0,$n,-1);
    $incumbentNext=array_fill(0,$n,-1);
    for ($i=1;$i<count($best['path']);$i++) $incumbentNext[$best['path'][$i-1]]=$best['path'][$i];
    if (!$tour) { $next[$end]=$start; $prev[$start]=$end; }
    $matrix=[];
    foreach ($rows as $i) foreach ($cols as $j) $matrix[]=$i===$j || (!$tour && $i===$start && $j===$end) ? -1 : $w[$i][$j];
    $root=reduceMatrix(compact('rows','cols','matrix','next','prev')+['baseBound'=>0,'parentId'=>null,'depth'=>0,'arc'=>null,
        'order'=>$order++,'history'=>'','visits'=>'','compatible'=>true]);
    $queue=new SplPriorityQueue();
    enqueueState($queue,$root,$best['cost']);
    $units=fn(?int $value)=>$value===null?null:$value/1000;
    $snapshots=function (array $state) use ($tour,$end,$units): array {
        $included=[];
        foreach ($state['next'] as $from=>$to) if ($to>=0) $included[]=['from'=>$from,'to'=>$to,'virtual'=>!$tour&&$from===$end];
        return ['included'=>$included,'reduced'=>['rows'=>$state['rows'],'cols'=>$state['cols'],
            'values'=>array_map(fn($v)=>$v<0?null:$units($v),$state['matrix'])]];
    };
    $makeStep=function (array $state,?array $arc,int $upperBound,string $decision,array $extra=[]) use ($units,$reasons): array {
        return $extra+['arc'=>$arc,'path'=>null,'totalCost'=>null,'bound'=>$units($state['bound']),'upperBound'=>$units($upperBound),
            'baseBound'=>$units($state['baseBound']),'rowReduction'=>$units($state['rowReduction']),
            'columnReduction'=>$units($state['columnReduction']),'split'=>null,'decision'=>$decision,'reason'=>$reasons[$decision]];
    };
    $splitState=function (array $state) use ($units): array {
        [$i,$j,$penalty]=chooseZero($state['matrix'],count($state['rows']));
        $include=restrictArc($state,$i,$j,true); $exclude=restrictArc($state,$i,$j,false);
        return [$include,$exclude,['from'=>$state['rows'][$i],'to'=>$state['cols'][$j],'penalty'=>$units($penalty),
            'includeBound'=>$units($include['bound']),'excludeBound'=>$units($exclude['bound'])]];
    };
    $finish=function (array $state,array $entry,int $id,int $upperBound) use ($deadline,$start,$tour,$n,$w,$treeLimit,$units,$makeStep,
        $snapshots,&$forcedSteps,&$interrupted,&$improved,&$best): array {
        $events=[]; $parentId=$id; $depth=$entry['depth']; $index=0;
        while ($state['rows']) {
            if (hrtime(true)>=$deadline) { $interrupted=true; break; }
            $column=forcedColumn($state);
            $arc=['from'=>$state['rows'][0],'to'=>$state['cols'][$column],'choice'=>'include'];
            $state=restrictArc($state,0,$column,true);
            $forcedSteps++;
            $decision='forced'; $path=$totalCost=null;
            if (!$state['rows']) {
                $path=[$start];
                while (count($path)<$n) $path[]=$state['next'][$path[count($path)-1]];
                if ($tour) $path[]=$start;
                $totalCost=routeCost($w,$path);
                $decision=$totalCost<$upperBound?'improved':'completed';
                if ($decision==='improved') $improved++;
                $best=['path'=>$path,'cost'=>$totalCost];
            }
            $eventId=$id.'.'.(++$index);
            if ($treeLimit) $events[]=['id'=>$eventId,'parentId'=>$parentId,'depth'=>++$depth,'visit'=>null,'unshownChildren'=>0]+
                $makeStep($state,$arc,$upperBound,$decision,$snapshots($state)+['path'=>$path,'totalCost'=>$units($totalCost)]);
            $parentId=$eventId;
        }
        if ($interrupted && $events) $events[count($events)-1]['unshownChildren']=1;
        return $events;
    };
    $recorded=[];

    while (!$interrupted && !$queue->isEmpty() && $visited<1_000_000 && hrtime(true)<$deadline) {
        $entry=$queue->extract(); $id=++$visited;
        ['bound'=>$bound,'parentId'=>$parentId,'depth'=>$depth,'arc'=>$arc,'history'=>$history,'visits'=>$visits,'compatible'=>$compatible]=$entry;
        $upperBound=$best['cost']; $events=[];
        if ($bound===null || $bound>$upperBound || ($bound===$upperBound && ($witness || !$compatible))) {
            $decision=$bound===null?'infeasible':'pruned';
            if ($id <= $recordLimit) $step=$makeStep($entry,$arc,$upperBound,$decision,$bound===$upperBound&&!$witness?['reason'=>$reasons['otherBranch']]:[]);
            $pruned++;
        } else {
            $state=$entry;
            if (isset($state['matrix'])) $state['matrix']=array_values(unpack('q*',$state['matrix']));
            else $state=restoreMatrix($root,$history);
            if (forcedColumn($state)!==null) {
                $step=$makeStep($state,$arc,$upperBound,'forced',$id<=$recordLimit||$treeLimit?$snapshots($state):[]);
                $events=$finish($state,$entry,$id,$upperBound);
                if (!$interrupted) $witness=['entry'=>$entry,'node'=>['id'=>$id,'parentId'=>$parentId,'depth'=>$depth,'visit'=>$id,
                    'unshownChildren'=>0]+$step,'events'=>$events];
            } else {
                [$include,$exclude,$split]=$splitState($state);
                ['from'=>$from,'to'=>$to]=$split;
                $follows=$incumbentNext[$from]===$to;
                $common=['parentId'=>$id,'depth'=>$depth+1,'visits'=>$treeLimit?$visits.pack('V',$id):''];
                $key=$history.chr($from).chr($to);
                enqueueState($queue,$common+['compatible'=>$compatible&&$follows,'arc'=>['from'=>$from,'to'=>$to,'choice'=>'include'],
                    'order'=>$order++,'history'=>$key."\x00"]+$include,$best['cost']);
                enqueueState($queue,$common+['compatible'=>$compatible&&!$follows,'arc'=>['from'=>$from,'to'=>$to,'choice'=>'exclude'],
                    'order'=>$order++,'history'=>$key."\x01"]+$exclude,$best['cost']);
                if ($id <= $recordLimit) $step=$makeStep($entry,$arc,$upperBound,'branch',['split'=>$split]+($bound===$upperBound?['reason'=>$reasons['equalBranch']]:[]));
            }
        }
        if ($id <= $recordLimit) {
            if ($id <= $traceLimit) $trace[]=$step;
            if ($id <= $treeLimit) {
                if ($parentId!==null) $treeNodes[$recorded[$parentId]]['unshownChildren']--;
                $recorded[$id]=count($treeNodes);
                $treeNodes[]=['id'=>$id,'parentId'=>$parentId,'depth'=>$depth,'visit'=>$id]+$step+
                    ['unshownChildren'=>$step['decision']==='branch'?2:(int)($interrupted&&!$events)];
                array_push($treeNodes,...$events);
            }
        }
    }
    $stopped=$interrupted||!$queue->isEmpty();
    $truncated=$visited>$treeLimit;
    $solutionChain=[];
    if ($treeLimit && $truncated && $witness) {
        $parentId=$incoming=null; $depth=0; $visits=$witness['entry']['visits'];
        restoreMatrix($root,$witness['entry']['history'],function ($state,$outgoing) use (&$solutionChain,&$parentId,&$incoming,&$depth,
            $visits,$splitState,$initialCost,$reasons,$makeStep) {
            [,, $split]=$splitState($state);
            $id=unpack('V',$visits,$depth*4)[1];
            $reason=$state['bound']===$initialCost?$reasons['equalBranch']:$reasons['branch'];
            $solutionChain[]=['id'=>$id,'parentId'=>$parentId,'depth'=>$depth,'visit'=>$id,'unshownChildren'=>0]+
                $makeStep($state,$incoming,$initialCost,'branch',['split'=>$split,'reason'=>$reason]);
            $parentId=$id; $incoming=$outgoing; $depth++;
        });
        array_push($solutionChain,$witness['node'],...$witness['events']);
    }
    return ['path'=>$best['path'],'cost'=>$best['cost']/1000,'n'=>$n,
        'mode'=>$tour?'tour':'path','method'=>'exact','time'=>(hrtime(true)-$began)/1e9,
        'isOptimal'=>!$stopped,'timedOut'=>$stopped,
        'rootBound'=>$units($root['bound']),'initialCost'=>$initialCost/1000,
        'visited'=>$visited,'pruned'=>$pruned,'improved'=>$improved,'forcedSteps'=>$forcedSteps,'trace'=>$trace,
        'tree'=>$collectTree ? [
            'nodes'=>$treeNodes,'displayedNodes'=>count($treeNodes),'recordedVisits'=>min($visited,$treeLimit),
            'totalVisited'=>$visited,'truncated'=>$truncated,'solutionChain'=>$solutionChain,
        ] : null];
}
