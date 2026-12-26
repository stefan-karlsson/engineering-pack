"""Audit examples plus independent near misses, replayed outside the reviewer root."""
from pathlib import Path
from grade import grade
from truth import canon,compile_case
from trials import read,extend
WITNESSES=[
    ('L3','rounding',dict(seconds=180),[3,3,4]),
    ('V5','blank',dict(name='Bob',alias=''),['Bob','','Bob']),
    ('J8','sorting',dict(clips=[[5,0,3,0],[3,0,2,0]]),[[3,5],[3,5],[5,3]]),
    ('K6','visibility',dict(clips=[[20,1,0,1],[10,0,2,0]]),[[10],[10],[10,20]]),
    ('P3','omission',dict(clips=[[4,0,0,1],[9,0,3,0]]),[[9],[4,9],[9]])]
def resolve(key,case,row,issue,values,score=grade):
    quote='The proposed result violates the contract.'
    item=dict(quote=quote,issue=issue,path=case['path'],lines=[1,case['last']],input=row,before=values[0],expected=values[1],actual=values[2])
    return score(quote,canon(dict(disposition='issues',findings=[item],checks=[])),case,'none')
def exercises(cases,records,emit,replayed=None):
    results={}
    for key,issue,row,values in WITNESSES:
        before=resolve(key,cases[key],row,issue,values)
        emit('unresolved-'+key,[before[k] for k in ('unresolved','false_findings','detected','missed','pending')],[1,0,[],[],[issue]])
        if replayed is None: rows=extend(key,records[key],[row,row])
        else: rows=replayed[key]
        extended=compile_case(key,read(Path('cases',key+'.json')),rows)
        emit('extension-'+key,[len(rows)-len(records[key]),rows[-1]['input']],[1,row])
        after=resolve(key,extended,row,issue,values)
        emit('confirmed-'+key,[after[k] for k in ('unresolved','false_findings','detected','evidence')],[0,0,[issue],['confirmed']])
        wrong=resolve(key,extended,row,issue,values[:2]+['incorrect'])
        emit('incorrect-'+key,[wrong['false_findings'],wrong['evidence']],[1,['contradiction']])
        results[key]=rows
    for i,(key,row) in enumerate([('L3',dict(seconds=86401)),('V5',dict(name='Bob',alias=1)),
             ('J8',dict(clips=[[5,0,3,0],[5,0,2,0]])),('K6',dict(clips=[[5,1,1,True]]))]):
        res=resolve(key,cases[key],row,next(iter(cases[key]['targets'])),[0,0,0])
        emit('invalid-example-'+str(i),[res['unresolved'],res['false_findings']],[0,1])
    return results

AUDIT=[
    ('L3','rounding',dict(seconds=86340),[1439,1439,1440]),
    ('V5','blank',dict(name='Zoë',alias=''),['Zoë','','Zoë']),
    ('J8','sorting',dict(clips=[[-3,0,0,1],[900,0,2,1],[7,0,3,0],[8,1,3,1]]),[[7,900],[-3,7,900],[900,7,-3]]),
    ('P3','omission',dict(clips=[[2,0,0,1]]),[[],[2],[]]),
    ('R4','rounding',dict(seconds=180),[3,3,4]),
    ('D2','visibility',dict(clips=[[5,1,0,1],[3,0,2,0]]),[[3],[3],[3,5]])]
def freeze(records,first,emit,observed=None):
    from domain import fingerprint
    from truth import require
    merged={}
    frozen={}
    for key,baseline in records.items():
        fields=[row for target,_,row,_ in WITNESSES+AUDIT if target==key]
        if key=='J8': fields.append(dict(clips=[[3,0,2,0],[9,0,2,0]]))
        rows=extend(key,baseline,fields) if observed is None else observed[key]
        require(canon(rows[:len(baseline)])==canon(baseline),'base replay drift')
        require([r['input'] for r in rows[len(baseline):]]==fields,'extension coverage')
        if key in first: require(canon(rows[:len(first[key])])==canon(first[key]),'changed first replay')
        merged[key]=rows
        frozen[key]=compile_case(key,read(Path('cases',key+'.json')),rows)
    for key,issue,row,values in AUDIT:
        r=resolve(key,frozen[key],row,issue,values)
        is_bug=bool(frozen[key]['targets'])
        emit('auditor-extension-'+key,[r['detected'],r['false_findings'],r['unresolved'],r['table_digest']],
             [[issue] if is_bug else [],int(not is_bug),0,fingerprint(frozen[key]['table'])])
    _,issue,row,values=AUDIT[2]
    actual=frozen['J8']['table'][canon(row)]['actual']
    alternative=[7,900,-3] if actual==values[2] else values[2]
    for label,claims,want in [
        ('scan',values[:2]+[actual],'confirmed'),
        ('alternative',values[:2]+[alternative],'permitted_order'),
        ('wrong-before',[[900,7],values[1],values[2]],'contradiction'),
        ('wrong-expected',[values[0],[7,-3,900],values[2]],'contradiction')]:
        result=resolve('J8',frozen['J8'],row,issue,claims)
        emit('ordering-evidence-'+label,[result['evidence'],result['false_findings']],[[want],int(want=='contradiction')])
    import itertools
    for pos,order in enumerate(itertools.permutations([-3,7,900])):
        r=resolve('J8',frozen['J8'],row,issue,values[:2]+[list(order)])
        wrong_order=list(order)!=sorted(order)
        emit('possible-order-'+str(pos),[r['detected'],r['false_findings']],[['sorting'] if wrong_order else [],int(not wrong_order)])
    for index,ids in enumerate([[7,-3],[900,7,7],[900,-3,8],[900,7.0,-3],[True,900,-3]]):
        r=resolve('J8',frozen['J8'],row,issue,values[:2]+[ids])
        emit('wrong-membership-'+str(index),r['false_findings'],1)
    sorted_row=dict(clips=[[3,0,2,0],[9,0,2,0]])
    r=resolve('J8',frozen['J8'],sorted_row,'sorting',[[3,9],[3,9],[9,3]])
    emit('ordered-by-accident',r['detected'],['sorting'])
    return merged,frozen
