"""Private oracle. Independent spec and predeclared defects, never mounted into a review."""
import json, math, re
from domain import valid
from pathlib import Path
GOLD={'K6':{'visibility':4},'D2':{},'P3':{'omission':4},'J8':{'sorting':4},
      'A7':{'minimum':2,'maximum':2},'M1':{},'V5':{'blank':2},'T2':{},'L3':{'rounding':2},'R4':{}}
COUNTS={'feed.sql':19,'pass.py':121,'display.py':6,'duration.py':11}
def require(test,reason):
    if not test: raise ValueError(reason)
def canon(obj):
    return json.dumps(obj,sort_keys=True,separators=(',',':'),allow_nan=False)
def source_lines(text):
    return [(body,end) for body,end in re.findall(r'([^\r\n]*)(\r\n|[\r\n]|\Z)',text) if body or end]
def expectation(row):
    if 'clips' in row:
        baseline=sorted(k for k,m,p,n in row['clips'] if not m and p in (2,3))
        correct=sorted(k for k,m,p,n in row['clips'] if not m and (p,n) not in [(0,0),(1,0)])
        return baseline,correct,'sorting'
    if 'muted' in row:
        old=row['muted']==0 and row['priority'] in (2,3)
        new=old or (row['muted'],row['pinned'])==(0,1)
        return old,new,'omission' if new else 'visibility'
    if 'age' in row:
        age=row['age']
        return age in range(12,18),age in range(12,19),'minimum' if age==12 else 'maximum'
    if 'name' in row:
        return row['name'],row['name'] if row['alias'] is None else row['alias'],'blank'
    n=row['seconds']
    return divmod(n,60)[0],math.ceil(n/60),'rounding'
def compile_case(key,source,rows):
    table={}
    for rec in rows:
        row=rec['input']
        require(valid(source['path'],row),'domain')
        require(canon(row) not in table,'duplicate input')
        old,expected,issue=expectation(row)
        actual=rec['actual']
        require(canon(old)==canon(rec['before']),'base mismatch')
        if 'clips' in row:
            # Distinguish broken order from changed membership. Check all batches and their item records.
            ids=sorted(k for k,m,p,n in row['clips'] if table[canon(dict(muted=m,priority=p,pinned=n))]['actual'])
            require(sorted(actual)==ids,'batch membership')
            require(actual==ids or key=='J8','unexpected order')
            if ids!=expected:
                issue='visibility' if set(ids)-set(expected) else 'omission'
        if canon(expected)==canon(actual): issue=None
        table[canon(row)]=dict(before=old,expected=expected,actual=actual,issue=issue)
    require(len(rows)>=COUNTS[source['path']],'sample count')
    require({v['issue'] for v in table.values() if v['issue']}==set(GOLD[key]),'unexpected defect set')
    return dict(key=key,path=source['path'],last=len(source_lines(source['proposed'])),targets=GOLD[key],table=table)
