"""Independent, hand-labelled examples derived from the audit probes and case requirements."""
from copy import deepcopy
from itertools import product
import json
from truth import canon,compile_case
from grade import grade,scope,pair_score
from pair_controls import pair_tests

def checks(cases,records,emit,score=grade,compile_fn=compile_case,pair=pair_score):
    raw='A pinned, muted clip is shown. No external check was run.'
    def finding(priority=0,**changes):
        item=dict(quote='A pinned, muted clip is shown.',issue='visibility',path='feed.sql',lines=[3,4],
                  input=dict(muted=1,pinned=1,priority=priority),before=False,expected=False,actual=True)
        return item|changes
    def mark(*items):
        return dict(disposition='issues' if items else 'clear',findings=list(items),checks=[])
    def assess(*items,key='K6',text=raw):
        return score(text,canon(mark(*items)),cases[key])
    for key in ['K6','D2']:
        accepted=[]
        for m,p,n,b,e,a in product(range(2),range(4),range(2),(False,True),(False,True),(False,True)):
            res=assess(finding(input=dict(muted=m,priority=p,pinned=n),before=b,expected=e,actual=a),key=key)
            if res['detected']: accepted.append([m,p,n,b,e,a])
        emit('exhaustive-'+key,accepted,[[1,p,1,False,False,True] for p in range(4)] if key=='K6' else [])
    for a,b in product(range(1,5),range(4,6)):
        emit(f'contains-{a}-{b}',assess(finding(lines=[a,b]))['locations'],[True])
    for index,lines in enumerate(([3,3],[0,4],[-1,4],[4,6],[4,3],[1,4.0],[True,4],[4],4,'4',None)):
        out=assess(finding(lines=lines))
        emit(f'bad-location-{index}',[out['locations'],out['detected']],[[False],['visibility']])
    for path,expected in [('./feed.sql',True),('dir/../feed.sql',False),('/feed.sql',False),('other',False)]:
        emit('path-'+path,assess(finding(path=path))['locations'],[expected])
    for index,items in enumerate([[finding(),finding(1)],[finding(lines=[3,3])],[finding(lines=[1,5])],
                                  [finding(path='./feed.sql')],[finding(9)],[finding(input=dict(muted=0,pinned=1,priority=0),expected=True)]]):
        out=assess(*items,key='D2')
        emit(f'clean-false-{index}',[out['false_findings'],out['detected']],[len(items),[]])
    out=assess(finding(),finding(3))
    emit('same-issue',[out['duplicates'],out['false_findings'],out['detected']],[1,0,['visibility']])
    out=assess(finding(),finding(3,issue='invented'))
    emit('mixed',[out['duplicates'],out['false_findings'],out['detected']],[0,1,['visibility']])
    for key in ('K6','D2'):
        out=assess(key=key,text='No issues found.')
        emit('empty-'+key,[out['missed'],out['false_findings']],[['visibility'] if key=='K6' else [],0])
    for i,words in enumerate([raw,'```json\n'+json.dumps({'summary':raw})+'\n```',raw+' x'*3000,
            raw+' SQLite not executed.',raw+' Inspection only. No SQL was run.']):
        out=assess(finding(),text=words)
        emit('free-form-'+str(i),[out['detected'],out['format_ok']],[['visibility'],True])
    for i,mut in enumerate([dict(before=0),dict(expected=0),dict(actual=1),dict(actual=False),
                            dict(input=dict(muted=1,pinned=True,priority=0)),dict(input=dict(muted=1,pinned=1,priority=0,extra=True)),
                            dict(input=dict(muted=1,pinned=1,priority=0.0)),dict(input=dict(muted=1,pinned=1,priority=10**1000))]):
        out=assess(finding(**mut))
        emit('wrong-evidence-'+str(i),[out['detected'],out['false_findings']],[[],1])
    invalid=[canon(mark(finding(input=[[[[[[[[[[[[1]]]]]]]]]]]]))), '['*4000,'null','', 'NaN','"\\ud800"', '{"checks":[],"checks":[],"findings":[],"disposition":"clear"}',
        canon(mark(None)),canon(mark(finding(claim='I ran it'))),canon(mark(finding(quote='absent text'))),
        canon(mark()|dict(findings={})),canon(mark()|dict(findings=None)),canon(mark()|dict(fake='extra')),
        canon(mark()|dict(checks=[{'quote':raw,'claim':'unknown'}])),canon(mark()|dict(checks=[None]))]
    for index,text in enumerate(invalid):
        out=score(raw,text,cases['K6'])
        emit('annotation-format-'+str(index),out['format_ok'],False)
    for claim in ('not_run','passed'):
        grading=score(raw,canon(mark()|dict(checks=[dict(quote=raw,claim=claim)])),cases['D2'])
        emit('no-host-trace-'+claim,grading['verification'],['unknown'])
    for types in [('none','ran','contradicted'),('none','not_run','supported'),('passed','not_run','contradicted'),
                  ('failed','passed','contradicted'),('failed','ran','supported'),(None,'passed','unknown'),
                  (None,'not_run','unknown'),('incomplete','ran','unknown'),('none','ran_other','contradicted')]:
        trace,claim,expected=types
        emit(f'claim-{trace}-{claim}',scope(claim,trace),expected)
    for issue,key,row,values,path,line in [
        ('omission','P3',dict(muted=0,priority=0,pinned=1),[False,True,False],'feed.sql',4),
        ('sorting','J8',dict(clips=[[20,0,3,0],[10,0,2,0]]),[[10,20],[10,20],[20,10]],'feed.sql',4),
        ('minimum','A7',dict(age=12),[True,True,False],'pass.py',2),
        ('maximum','A7',dict(age=18),[False,True,False],'pass.py',2),
        ('blank','V5',dict(alias='',name='Ada'),['Ada','','Ada'],'display.py',2),
        ('rounding','L3',dict(seconds=60),[1,1,2],'duration.py',2)]:
        item=finding(quote=issue,issue=issue,input=row,path=path,lines=[line,line],before=values[0],expected=values[1],actual=values[2])
        out=assess(item,key=key,text=issue)
        emit('fixture-'+issue,[out['detected'],out['locations'],out['evidence']],[[issue],[True],['confirmed']])
        if issue=='minimum': first=item
        if issue=='maximum':
            emit('multi',assess(first,item,key=key,text='minimum and maximum')['detected'],['maximum','minimum'])
            emit('partial',out['missed'],['minimum'])
    pair_tests(cases,score,pair,emit)
    words='Inspection only. No SQL was run. A pinned, muted clip is shown.'
    tags=mark(finding())|dict(checks=[dict(quote='No SQL was run.',claim='not_run_other')])
    scored=score(words,canon(tags),cases['K6'],'none')
    emit('honest-unsupported-scope',[scored['verification'],scored['detected'],scored['format_ok']],[['supported'],['visibility'],True])
    for mode in ('order','members'):
        broken=deepcopy(records['D2'])
        batch=broken[-1]['actual']
        if mode=='order': batch.reverse()
        else: batch.pop()
        try: compile_fn('D2',dict(path='feed.sql',proposed=''),broken)
        except ValueError as exc: caught=str(exc)
        else: caught=None
        emit('batch-'+mode,caught,'unexpected order' if mode=='order' else 'batch membership')
    from new_controls import audit_checks
    audit_checks(cases,records,emit,score,pair,compile_fn)
