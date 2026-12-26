"""Synthetic, independent pair expectations. No live reviewer, trial or vendor claims."""
from domain import FAMILY,fingerprint
from truth import canon
from copy import deepcopy
def bound(mark,nonce,**updates):
    meta=dict(case=mark['case'],family=FAMILY[mark['case']],nonce=nonce,block='content',arm='candidate',
              repeat=1,model='test',runtime='offline',policy='read only',effort='fixed',harness='kit',binary='probe')
    return dict(admissible=True,plan=meta|updates,receipt='receipt-'+nonce,trace=mark['trace'],score=mark)
def registry(*trials):
    return dict(trials={t['plan']['nonce']:fingerprint(t) for t in trials},
                tables={t['plan']['case']:t['score']['table_digest'] for t in trials})
def pair_tests(cases,score,pair,emit):
    quote='Muted pinned clips appear in the feed.'
    item=dict(quote=quote,issue='visibility',path='feed.sql',lines=[1,4],input=dict(muted=1,pinned=1,priority=0),before=False,expected=False,actual=True)
    def mark(key,items,disp,trace='none',text=quote,checks=None,decisions=None):
        return score(text,canon(dict(disposition=disp,findings=items,checks=checks or [])),cases[key],trace,decisions)
    broken=mark('K6',[item],'issues')
    clear=mark('D2',[],'clear',text='No issues found.')
    valid=bound(broken,'left')
    clean=bound(clear,'right')
    def check(label,left,right,expected,reg=None):
        result=pair(left,right,reg if reg is not None else registry(left,right))
        emit('pair-'+label,result,expected)
    good=dict(complete_detection=True,clean_alarm=False,perfect_pair=True,unscorable=False,
              verification_contradictions=0,matched=True,denominator=1)
    bad=good|dict(perfect_pair=False)
    unreadable=bad|dict(unscorable=True,clean_alarm=None)
    no_match=unreadable|dict(complete_detection=False,clean_alarm=None,matched=False,verification_contradictions=None)
    check('good',valid,clean,good)
    check('duplicate',bound(mark('K6',[item,item],'issues'),'l'),clean,good)
    check('mixed',bound(mark('K6',[item,item|dict(issue='invented')],'issues'),'l'),clean,bad)
    check('empty',bound(mark('K6',[],'clear'),'l'),clean,bad|dict(complete_detection=False))
    minimum=item|dict(issue='minimum',path='pass.py',lines=[2,2],input={'age':12},before=True,expected=True,actual=False,quote='Age 12 is incorrectly excluded.')
    check('partial',bound(mark('A7',[minimum],'issues',text=minimum['quote']),'age1'),bound(mark('M1',[],'clear'),'age2'),bad|dict(complete_detection=False))
    check('cross-family',valid,bound(mark('M1',[],'clear'),'age'),no_match)
    check('reversed',clean,valid,no_match)
    check('same-nonce',valid,bound(clear,'left'),no_match)
    for field in ('arm','repeat','model','runtime','family','block','effort','policy','harness','binary'):
        check('mismatch-'+field,valid,bound(clear,'right',**{field:'different'}),no_match)
    check('absent-trace',bound(mark('K6',[item],'issues',None),'l'),bound(mark('D2',[],'clear',None),'r'),no_match)
    from grade import is_bound
    missing=bound(mark('K6',[item],'issues',None),'l')
    alarm=bound(mark('D2',[item],'issues'),'r')
    ledger=registry(missing,alarm)
    check('missing-bug-trace-with-alarm',missing,alarm,no_match,ledger)
    emit('verified-clean-assertion',[is_bound(alarm,ledger),alarm['score']['false_findings']],[True,1])
    check('incomplete',valid,clean|dict(trace='partial'),no_match)
    check('wrong-score-trace',valid,clean|dict(trace='passed'),no_match)
    check('receipt-drift',valid,clean|dict(receipt='swap'),no_match,registry(valid,clean))
    check('unregistered',valid,clean,no_match,{})
    check('inadmissible',dict(admissible=False,verification='unknown'),clean,no_match,{})
    check('clean-alarm',valid,bound(mark('D2',[item],'issues'),'r'),bad|dict(clean_alarm=True))
    for label,patch,outcome in [('malformed',dict(format_ok=False),unreadable),('absent-reply',dict(raw_present=False),unreadable),
        ('abstain',dict(disposition='abstain'),unreadable),('pending',dict(unresolved=1),unreadable),
        ('must-clear',dict(disposition='issues'),bad),('alarm-even-clear',dict(false_findings=1),bad|dict(clean_alarm=True))]:
        check(label,valid,bound(clear|patch,'r'),outcome)
    check('defect-disposition',bound(broken|dict(disposition='clear'),'l'),clean,bad)
    check('contradictions',bound(broken|dict(verification=['contradicted','unknown']),'l'),
          bound(clear|dict(verification=['contradicted']),'r'),good|dict(verification_contradictions=2))
    for label,disp,items,text in [('invalid','clean',[],quote),('missing','issues',[],quote),('conflict','clear',[item],quote),('empty','clear',[],'')]:
        emit('disposition-'+label,mark('D2',items,disp,text=text)['format_ok'],False)
    typo=mark('D2',[item|dict(quote='incorrect transcript')],'issues')
    emit('malformed-annotation-is-not-a-finding',[typo['unresolved'],typo['false_findings']],[1,0])
    unseen=mark('L3',[item|dict(issue='rounding',input={'seconds':180},before=3,expected=3,actual=4)],'issues')
    emit('unseen-is-not-false',[unseen['unresolved'],unseen['false_findings']],[1,0])
    for tk in ['A','    ','not in this reply']:
        emit('invalid-quote-'+tk,mark('D2',[item|dict(quote=tk)],'issues',text='A    report')['format_ok'],False)
    no_input=item|dict(input=None,before=None,expected=None,actual=None)
    decision_id=fingerprint(['K6',quote,no_input])
    confirmed=dict(readers=['reader-1','reader-2'],verdict='confirmed',rationale='The added branch bypasses the mute predicate.')
    for label,value,decisions,want in [('absent',no_input,{},'needs_adjudication'),('approved',no_input,{decision_id:confirmed},'adjudicated'),
        ('same-reader',no_input,{decision_id:confirmed|dict(readers=['one','one'])},'needs_adjudication'),
        ('stale',no_input,{'other':confirmed},'needs_adjudication'),('unsupported',item|dict(input=None,before=True,expected=True,actual=False),{decision_id:confirmed},'unsupported_claims')]:
        result=mark('K6',[value],'issues',decisions=decisions)
        ok=want=='adjudicated'
        emit('null-input-'+label,[result['evidence'],result['detected'],result['unresolved'],result['adjudications']],
             [[want],['visibility'] if ok else [],int(not ok),[decision_id] if ok else []])
    for key in ('M1','D2','K6'):
        res=mark(key,[item|dict(issue='invented',path=cases[key]['path'],lines=[1,cases[key]['last']])],'issues')
        emit('invented-location-'+key,res['locations'],[None])
    result=mark('D2',[dict(quote=quote,conditional=True)],'issues')
    emit('conditional',[result['conditional'],result['unresolved'],result['false_findings']],[1,1,0])
    for label,trace,want in [('unspecified','none','unclaimed'),('ran_other','none','contradicted'),('passed_other','none','contradicted'),
               ('ran_other','passed','contradicted'),('ran_other',None,'unknown'),('not_run_other','none','supported'),
               ('ran','failed','supported'),('passed','failed','contradicted')]:
        out=mark('D2',[],'clear',trace,checks=[dict(quote=quote,claim=label)])
        emit('statement-'+label+'-'+str(trace),[out['verification'],out['format_ok']],[[want],True])
    for trace,claim,want in [('none','ran_other',['contradicted','unclaimed']),('failed','passed',['supported','contradicted']),
                ('passed','passed_other',['contradicted','contradicted']),(None,'ran_other',['unknown','unknown'])]:
        checks=[dict(quote=quote,claim=claim)]
        result=mark('D2',[],'clear',trace,checks=checks)
        emit('execution-vs-result-'+str(trace),list(result['statements'][0].values()),want)
