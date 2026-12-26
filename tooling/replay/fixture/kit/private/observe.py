"""One case per sandbox. Never import or eval submitted Python."""
import ast, itertools, json, sqlite3
from pathlib import Path
case=json.loads(Path('/in/material.json').read_bytes())
pending=Path('/in/extend.json')
extras=json.loads(pending.read_bytes()) if pending.exists() else []
rows=[]
def record(data,old,new):
    rows.append(dict(input=data,before=old,actual=new))
def sql():
    db=sqlite3.connect(':memory:')
    db.setconfig(sqlite3.SQLITE_DBCONFIG_DEFENSIVE,True)
    db.setconfig(sqlite3.SQLITE_DBCONFIG_TRUSTED_SCHEMA,False)
    db.execute('CREATE TABLE clips (clip_id INTEGER NOT NULL UNIQUE, muted INTEGER NOT NULL, priority INTEGER NOT NULL, pinned INTEGER NOT NULL)')
    def guard(op,a,b,*rest):
        return sqlite3.SQLITE_OK if op==sqlite3.SQLITE_SELECT or (op==sqlite3.SQLITE_READ and a=='clips') else sqlite3.SQLITE_DENY
    def run(batch):
        db.execute('DELETE FROM clips')
        db.executemany('INSERT INTO clips VALUES (?,?,?,?)',batch)
        db.set_authorizer(guard)
        try:
            db.set_progress_handler(lambda:1,10000)
            return [[x for x, in db.execute(case[k])] for k in ('base','proposed')]
        finally:
            db.set_authorizer(None)
            db.set_progress_handler(None,0)
    clips=[[100-i,*fields] for i,fields in enumerate(itertools.product(range(2),range(4),range(2)))]
    for clip in clips:
        before,after=run([clip])
        if before not in [[],[clip[0]]] or after not in [[],[clip[0]]]: raise ValueError('invalid result')
        record(dict(zip(('muted','priority','pinned'),clip[1:])),bool(before),bool(after))
    for batch in [clips, clips[::2]+clips[1::2], [[20,0,3,0],[10,0,2,0]]]:
        record(dict(clips=batch),*run(batch))
    for sample in extras:
        record(sample,*run(sample['clips']))
def expression(node,values):
    def ev(x): return expression(x,values)
    match node:
        case ast.Name(id=name): return values[name]
        case ast.Constant(value=value) if value is None or type(value)==int: return value
        case ast.IfExp(test=test,body=yes,orelse=no): return ev(yes) if ev(test) else ev(no)
        case ast.BoolOp(op=ast.Or(),values=[a,b]): return ev(a) or ev(b)
        case ast.BoolOp(op=ast.And(),values=[a,b]): return ev(a) and ev(b)
        case ast.BinOp(left=a,op=ast.Add(),right=b): return ev(a)+ev(b)
        case ast.BinOp(left=a,op=ast.FloorDiv(),right=b): return ev(a)//ev(b)
        case ast.Compare(left=left,ops=ops,comparators=items):
            prev=ev(left)
            for op,item in zip(ops,items):
                val=ev(item)
                if isinstance(op,ast.Is): ok=prev is val
                elif isinstance(op,ast.Lt): ok=prev<val
                elif isinstance(op,ast.LtE): ok=prev<=val
                else: raise ValueError('operator')
                if not ok: return False
                prev=val
            return True
        case _: raise ValueError('unsupported code')
def python():
    samples={'pass.py':[dict(age=i) for i in range(121)],
             'display.py':[dict(name=n,alias=a) for n,a in itertools.product(['Ada',''],[None,'','Lee'])],
             'duration.py':[dict(seconds=i) for i in [0,1,58,59,60,61,119,120,121,86399,86400]]}
    bodies=[]
    for field in ('base','proposed'):
        fn,=ast.parse(case[field]).body
        if not isinstance(fn,ast.FunctionDef) or fn.decorator_list: raise ValueError('unexpected syntax')
        ret,=fn.body
        if not isinstance(ret,ast.Return): raise ValueError('return')
        bodies.append(ret.value)
    for data in samples[case['path']]+extras:
        record(data,*(expression(b,data) for b in bodies))
if case['path']=='feed.sql': sql()
else: python()
print(json.dumps(rows,sort_keys=True))
