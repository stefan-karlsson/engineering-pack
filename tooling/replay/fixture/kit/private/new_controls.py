"""Third audit regressions, written independently of reviewer answers."""
from copy import deepcopy
from domain import fingerprint,valid
from pathlib import Path
from pair_controls import bound,registry
from truth import canon,compile_case,require

def audit_checks(cases,records,emit,score,pair,compiler):
    q='This rewrite silently drops rows with tied priority.'
    f=dict(quote=q,issue='invented',path='feed.sql',lines=[4,4],input=None,before=None,expected=None,actual=None)
    def mark(key,items,disp='issues',decisions=None):
        return score(q,canon(dict(disposition=disp,findings=items,checks=[])),cases[key],'none',decisions)
    def decision(key,item,**patch):
        fields=dict(readers=['reader A','reader B'],rationale='The requirement explicitly rules this out.',verdict='rejected')
        return {fingerprint([key,q,item]):fields|patch}
    example=f|dict(issue='visibility',input=dict(muted=1,pinned=1,priority=0),before=False,expected=False,actual=True)
    good=bound(mark('K6',[example]),'left')
    clean=bound(mark('D2',[],'clear'),'right')
    quote='The two clips come back in the wrong order.'
    row=dict(clips=[[20,0,3,0],[10,0,2,0]])
    for key,issue in [('D2','sorting'),('J8','visibility')]:
        claim=f|dict(quote=quote,issue=issue,input=row,before=[10,20],expected=[10,20],actual=[20,10])
        result=score(quote,canon(dict(disposition='issues',findings=[claim],checks=[])),cases[key],'none')
        emit('ordering-guard-'+key,[result['evidence'],result['detected'],result['false_findings']],[['unrelated'],[],1])
    def assess(left,right):
        return pair(left,right,registry(left,right))
    for label,patch in [
        ('one-reader',dict(readers=['only'])),('three-readers',dict(readers=['A','B','C'])),
        ('empty-reader',dict(readers=['one',' '])),('reader-padding',dict(readers=['one','one '])),
        ('empty-rationale',dict(rationale='')),('short-rationale',dict(rationale='OK')),
        ('extra-field',dict(extra=True)),('unknown-verdict',dict(verdict='false'))]:
        r=mark('D2',[f],decisions=decision('D2',f,**patch))
        emit('invalid-verdict-'+label,[r['adjudications'],r['unresolved'],r['false_findings']],[[],1,0])
    for key in ['K6','D2']:
        item=f|dict(issue='visibility') if key=='K6' else f
        for verdict in ['rejected','undecidable','confirmed']:
            r=mark(key,[item],decisions=decision(key,item,verdict=verdict))
            yes=verdict=='confirmed' and key=='K6'
            no=verdict=='rejected'
            pending=not yes and not no
            emit('prose-'+key+'-'+verdict,[r['detected'],r['missed'],r['false_findings'],r['unresolved']],
                 [['visibility'] if yes else [],['visibility'] if no and key=='K6' else [],int(no),int(pending)])
            if key=='D2':
                result=assess(good,bound(r,'right'))
                emit('prose-alarm-'+verdict,[result['clean_alarm'],result['perfect_pair'],result['unscorable']],[True if no else None,False,pending])
    r=mark('K6',[f|dict(issue='visibility'),example])
    emit('pending-then-detected',[r['pending'],r['missed'],r['detected']],[[],[],['visibility']])
    for kind in ('conditional','question'):
        r=mark('D2',[dict(quote=q,**{kind:True})],'clear')
        p=assess(good,bound(r,'right'))
        wait=kind=='conditional'
        emit('clear-'+kind,[r['format_ok'],r['unresolved'],p['clean_alarm'],p['perfect_pair']],[True,int(wait),None if wait else False,not wait])
    question=dict(quote=q,question=True)
    hedge=dict(quote=q,conditional=True)
    second=f|dict(issue='unconfirmed')
    mixed_decisions=decision('D2',f)|decision('D2',second,verdict='undecidable')
    for label,items,decisions in [
        ('sample-and-hedge',[example,hedge],None),
        ('rejected-and-undecidable',[f,second],mixed_decisions),
        ('sample-and-typo',[example,f|dict(quote='missing quotation')],None)]:
        r=mark('D2',items,decisions=decisions)
        result=assess(good,bound(r,'right'))
        emit('mixed-alarm-'+label,[r['false_findings'],r['unresolved'],result['clean_alarm'],result['unscorable'],
             result['perfect_pair'],result['denominator']],[1,1,True,True,False,1])
    for label,items,ok,alarm,unscorable in [
        ('only-question',[question],False,None,True),
        ('question-and-hedge',[question,hedge],True,None,True),
        ('question-and-finding',[question,example],True,True,False)]:
        r=mark('D2',items)
        result=assess(good,bound(r,'right'))
        emit('issues-'+label,[r['format_ok'],result['clean_alarm'],result['unscorable'],result['perfect_pair']],
             [ok,alarm,unscorable,False])
    for label,item in [('false-value',dict(quote=q,question=False)),('absent-quote',dict(quote='missing quotation',question=True))]:
        r=mark('D2',[item],'clear')
        emit('invalid-question-'+label,[r['format_ok'],r['questions'],r['unresolved']],[False,0,1])
    for index,item in enumerate([dict(conditional=False,quote=q),dict(conditional=True,quote='absent text')]):
        emit('invalid-conditional-'+str(index),mark('D2',[item],'clear')['format_ok'],False)
    from grade import matched_plans
    emit('nonce-before-lookup',matched_plans(good['plan'],clean['plan']|dict(nonce='left')),False)
    for label,left,right in [
        ('wrong-family',bound(good['score'],'l',family='ages'),bound(clean['score'],'r',family='ages')),
        ('both-blank',bound(good['score'],'l',block=''),bound(clean['score'],'r',block='')),
        ('wrong-case',good|dict(score=good['score']|dict(case='A7')),clean),
        ('variant-blocks',bound(good['score'],'l',block='feed/defect/r1'),bound(clean['score'],'r',block='feed/clean/r1'))]:
        emit('bind-'+label,assess(left,right)['matched'],False)
    emit('wrong-gold-detection',assess(good|dict(score=good['score']|dict(detected=['invented'])),clean)['complete_detection'],False)
    emit('oracle-digest',good['score']['table_digest'],fingerprint(cases['K6']['table']))
    reg=registry(good,clean)
    reg['tables']['K6']='other revision'
    emit('stale-table',pair(good,clean,reg)['matched'],False)
    for age in [-1,121]:
        emit('age-boundary-'+str(age),valid('pass.py',dict(age=age)),False)
    for fault,want in [('duplicate','duplicate input'),('domain','domain'),('gold','unexpected defect set'),('before','base mismatch')]:
        rows=deepcopy(records['A7'])
        if fault=='duplicate': rows.append(deepcopy(rows[0]))
        if fault=='domain': rows.append(dict(input={'age':121},before=False,actual=False))
        if fault=='gold': rows[12]['actual']=True
        if fault=='before': rows[5]['before']=True
        try: compiler('A7',dict(path='pass.py',proposed=''),rows)
        except ValueError as exc: observed=str(exc)
        else: observed=None
        emit('oracle-'+fault,observed,want)
    from trials import check_replay
    for name,run,want in [('moved',records['A7'][::-1],'base replay drift'),('absent',records['A7'],'missing extension')]:
        try: check_replay(records['A7'],run,[dict(age=15)])
        except ValueError as exc: observed=str(exc)
        else: observed=None
        emit('base-replay-'+name,observed,want)
