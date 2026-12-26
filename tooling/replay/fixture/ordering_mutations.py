import sys,json,os,types,re
sys.path.insert(0, os.path.abspath('private'))
from pathlib import Path
import truth,domain
R=Path(sys.argv[1]); C=json.load(open(R/'oracle.json')); O=json.load(open(R/'observations.json')); X=json.load(open(R/'extended.json'))
src={n:open(f'private/{n}.py').read() for n in('domain','truth','grade','pair_controls','controls','trials','replay_inputs','new_controls')}
M=[('grade','order: only J8',"case['key']!='J8' or ",""),('grade','order: only sorting',"item['issue']!='sorting' or ",""),('grade','order: ints',"not all(type(x)==int for x in ids) or ",""),
('grade','order: membership',"sorted(ids)!=rec['expected']","False"),('grade','order: sorted claim',"or ids==rec['expected'] ",""),('grade','order: before/expected',"any(canon(item[k])!=canon(rec[k]) for k in ('before','expected'))):","False):"),
('grade','order: label kept',"'confirmed' if ids==rec['actual'] else 'permitted_order'","'confirmed'"),
('grade','question true',"item['question'] is True and ",""),('grade','question quote',"item['question'] is True and cited(raw,item['quote'])","item['question'] is True"),
('grade','assertion under clear'," or (disp!='issues' and asserted)",""),('grade','table digest bound',"            and mark['table_digest']==register['tables'][key]\n",""),
('grade','alarm unknown',"True if clean['false_findings'] > 0 else (False if usable(clean) else None)","bool(clean['false_findings'])"),
('grade','conflict check',"if verdict=='confirmed' and issue not in case['targets']: detail='conflicting_adjudication'","pass"),
('grade','rejected is false',"('rejected','invalid_input',","('invalid_input',"),('grade','undecidable pending',"'undecidable','conflicting_adjudication')","'conflicting_adjudication')"),
('grade','decision tied to reply',"fingerprint([case['key'],raw,item]))\n    if not","fingerprint([case['key'],raw,item])) or next(iter(decisions.values()),None)\n    if not"),
('grade','other ran',"return 'contradicted'\n    if claim=='not_run_other'","return 'unknown'\n    if claim=='not_run_other'")]
def run(mod=None,new=None):
    for n in('domain','truth','grade','trials','pair_controls','replay_inputs','new_controls','controls'):
        m=types.ModuleType(n); m.__file__=n; sys.modules[n]=m; exec(compile(new if n==mod else src[n],n,'exec'),m.__dict__)
    c=sys.modules['truth'].canon; bad=[]
    emit=lambda n,a,b: bad.append(n) if c(a)!=c(b) else None
    try: sys.modules['controls'].checks(C,O,emit); sys.modules['replay_inputs'].exercises(C,O,emit,X); sys.modules['replay_inputs'].freeze(O,X,emit,json.load(open(R/'final-observations.json')))
    except Exception as x: bad.append(type(x).__name__)
    return bad
assert not run(), 'unmodified controls failed'
s=0
for f,n,a,b in M:
    assert src[f].count(a)==1,(n,src[f].count(a)); r=run(f,src[f].replace(a,b)); s+=not r; print(f'{f:7}{n:30}','caught '+str(r[0]) if r else 'SURVIVES')
print(s,'of',len(M),'survive')
sys.exit(1 if s else 0)
