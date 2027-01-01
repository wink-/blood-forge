"""Executable-level regression for the first native Blood Forge slice.

Run against a fresh release build; Python is test-only, never part of runtime.
Workshop oracle: https://github.com/wink-/cad-workshop/tree/ea6e246b900ef2842489dc3eb3aee6f2020b2e9f
"""
import copy
import json
import math
import subprocess
import sys
from pathlib import Path

binary = str(Path(sys.argv[1]).resolve())


def invoke(args, request=None, expect=0, raw=None):
    run = subprocess.run([binary, *args], input=raw if raw is not None else (json.dumps(request) if request is not None else ''), capture_output=True, text=True, timeout=30)
    assert run.returncode == expect, (args, run.returncode, run.stdout, run.stderr)
    return json.loads(run.stdout)


def near(actual, expected):
    assert math.isclose(actual, expected, rel_tol=0, abs_tol=1e-8), (actual, expected)


def wood(boards, units='mm', clearances=(), expect=0):
    r = invoke(['wood-check'], {'units':units, 'boards':boards, 'clearances':clearances}, expect)
    assert r['fabrication_ready'] is False
    return r


def board(id, at, size):
    return {'id':id,'at':at,'size':size}


r = invoke(['units','10 17/64 in'])
near(r['mm'], 260.746875)
assert r['inches_64'] == '10-17/64"'
near(invoke(['units',r['inches_64']])['mm'],r['mm'])
near(invoke(['units','24','in'])['mm'],609.6)
near(invoke(['units','24'])['mm'],24)
near(invoke(['units','10.27 in'])['mm'],260.858)
assert invoke(['units','17/0 in'], expect=2)['code']=='invalid_length'
assert invoke(['units','24','m'], expect=2)['code']=='invalid_unit'

# Workshop's pinned 6-slat/2-rail program, expanded into native cuboids.
slats = [board('face-%02d' % (i+1), [144*i,0,0], [80,20,500]) for i in range(6)]
rails = [board('back-01',[0,20,30],[800,35,55]),board('back-02',[0,20,415],[800,35,55])]
valid = wood(slats+rails)
assert valid['ok'] and valid['bounds_size_mm']==[800,55,500]
assert len(valid['contacts'])==12 and len(valid['groups'])==1 and not valid['overlaps']
assert {p['first'] for p in valid['contacts']}=={p['id'] for p in slats}
assert {p['second'] for p in valid['contacts']}=={p['id'] for p in rails}
bad=copy.deepcopy(rails)
for rail in bad: rail['at'][1]+=5
rejected=wood(slats+bad,expect=1)
assert not rejected['ok'] and len(rejected['groups'])==8 and not rejected['contacts']
assert any(d['code']=='disconnected_group' for d in rejected['diagnostics'])
near(rejected['nearest_gap']['width_mm'], 5)
assert rejected['nearest_gap']['axis'] == 1

# Same measured-stock shelf in two coordinate unit systems; preserve identities.
t=23/32
shelf=[board('left',[0,0,0],[t,12,12]),board('right',[24-t,0,0],[t,12,12]),board('shelf',[t,0,4],[24-2*t,12,t])]
requirement=[{'first':'left','second':'right','axis':0,'minimum':24-2*t}]
inches=wood(shelf,'in',requirement)
metric=copy.deepcopy(shelf)
for p in metric:
    for key in ('at','size'): p[key]=[x*25.4 for x in p[key]]
req_mm=[dict(requirement[0],minimum=(24-2*t)*25.4)]
mm=wood(metric,'mm',req_mm)
near(inches['clearances'][0]['result']['width_mm'],573.0875)
near(mm['clearances'][0]['result']['width_mm'],573.0875)
assert inches['groups']==mm['groups'] and inches['contacts']==mm['contacts']
assert inches['clearances'][0]['result']['ok'] and inches['bounds_size_mm'][0]==609.6
# Failed clearance requirement is not confused with connected geometry.
assert not wood(shelf,'in',[dict(requirement[0],minimum=23)],expect=1)['clearances'][0]['result']['ok']

# Touch is not overlap; edges and points do not constitute shared-face joints.
base=board('a',[0,0,0],[40,40,40])
for xyz,rc,contacts,overlaps in [([0,40,0],0,1,0),([0,39,0],1,0,1),([0,42,0],1,0,0),([40,40,0],1,0,0),([40,40,40],1,0,0)]:
    report=wood([base,board('b',xyz,[40,40,40])],expect=rc)
    assert len(report['contacts'])==contacts and len(report['overlaps'])==overlaps

# Reject malformed/unsupported semantics, rather than silently accepting more than this slice implements.
assert invoke(['wood-check'], {'units':'mm','boards':[board('a',[0,0],[1,1,1])]},expect=2)['code']=='invalid_board'
assert invoke(['wood-check'], {'units':'mm','boards':[], 'joints':[]},expect=2)['code']=='invalid_json'
assert invoke(['wood-check'],raw='{"units":"mm","boards":[] ,"units":"in"}',expect=2)['code']=='invalid_json'
assert invoke(['wood-check'], {'units':'feet','boards':[]},expect=2)['code']=='invalid_unit'
assert not wood([base,dict(base)],expect=1)['input_ok']
assert invoke(['wood-check'], {'units':'mm','boards':[base]*101}, expect=2)['code']=='input_too_large'
assert not wood([board('zero',[0,0,0],[0,10,10])],expect=1)['input_ok']
assert invoke(['wood-check'],raw=' '*1048577,expect=2)['code']=='input_too_large'
bad_clr = wood(shelf, 'in', [{'first': 'left', 'second': 'missing', 'axis': 0, 'minimum': 1}], expect=1)
assert bad_clr['input_ok'] is False and bad_clr['clearances'][0]['result']['valid'] is False
print('native CLI: units, 2-unit shelf parity, 8-board Workshop oracle, contacts, clearances and malformed input passed')
