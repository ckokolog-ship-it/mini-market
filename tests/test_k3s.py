"""test_k3s.py -- mm-api in k3s (k3s/): the scripts parse; the manifest has the image of the nodes, its password from a
Secret (never in the repo), no wallet, the port 8300 outside, no token of Kubernetes; myDATA sent by one mm-api at a
time (the turn of MyData). Runs everywhere.

    python3 -m pytest -q tests/test_k3s.py
"""
import os
import re
import subprocess

import yaml

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


def text(*p):
    with open(os.path.join(ROOT, *p), encoding='utf-8') as f:
        return f.read()


def test_the_scripts_parse():
    for f in ('ship.sh', 'deploy.sh'):
        subprocess.run(['bash', '-n', os.path.join(ROOT, 'k3s', f)], check=True)


def test_the_manifest():
    y = text('k3s', 'mm-api.yaml')
    assert 'image: localhost/mm/mm-api:@TAG@' in y and 'imagePullPolicy: IfNotPresent' in y
    assert 'replicas: 2' in y and 'kind: PodDisruptionBudget' in y and 'automountServiceAccountToken: false' in y
    assert 'secretKeyRef:' in y and 'name: mm-db' in y and 'value: "@DB_URL@"' in y
    assert 'name: MM_TNS_ADMIN\n              value: ""' in y, 'no wallet in the cluster'
    assert 'type: LoadBalancer' in y and 'port: 8300' in y and 'targetPort: 8090' in y
    assert 'secretName: mm-mydata' in y and 'optional: true' in y
    assert not re.search(r'(?i)password:\s*\S', y.replace('key: password', ''))


def test_deploy_asks_the_password():
    d = text('k3s', 'deploy.sh')
    assert 'read -rsp' in d and '--from-file=password=/dev/stdin' in d and 'SERVICE_NAME=mm_rw' in d
    assert '192.168.178.221' in d and '192.168.178.222' in d and '192.168.178.223' in d and 'shred -u' in d
    s = text('k3s', 'ship.sh')
    assert 'k3s ctr images import' in s and 'docker save' in s and './mvnw' in s


def test_mydata_one_sender_at_a_time():
    m = text('api', 'src', 'main', 'java', 'mm', 'api', 'MyData.java')
    assert "for update skip locked" in m and 'MYDATA_SENDER' in m and 'static boolean takeTurn' in m
    main = text('api', 'src', 'main', 'java', 'mm', 'api', 'Main.java')
    assert 'MyData.takeTurn(turn)' in main and 'turn.rollback()' in main


def test_deploy_at_the_dr_site_dbdr_first():
    d = text('k3s', 'deploy.sh')
    assert 'if [ "$(hostname -s)" = appdr ]' in d
    lab, dr = re.findall(r"DG_URL='([^']*)'", d)
    assert lab.index('192.168.178.221') < lab.index('192.168.182.221')
    assert dr.index('192.168.182.221') < dr.index('192.168.178.221')


def test_the_routes_of_the_deliveries():
    """routing.yaml: OSRM (the map of Attica prepared once, in its volume) and VROOM on it, the port 8400 for the
    shop; deploy.sh applies it, ship.sh takes it; mm-api finds VROOM in the cluster"""
    docs = list(yaml.safe_load_all(text('k3s', 'routing.yaml')))
    kinds = [(d['kind'], d['metadata']['name']) for d in docs]
    assert ('Deployment', 'osrm') in kinds and ('Deployment', 'vroom') in kinds and ('PersistentVolumeClaim', 'osrm-data') in kinds
    osrm = [d for d in docs if d['kind'] == 'Deployment' and d['metadata']['name'] == 'osrm'][0]['spec']['template']['spec']
    fetch, prep = osrm['initContainers']
    assert '[ -s /data/attica.osm.pbf ]' in fetch['args'][0] and 'osmconvert' in fetch['args'][0]
    assert '[ -s /data/attica.osrm.mldgr ]' in prep['args'][0] and 'osrm-customize' in prep['args'][0]
    # the memory: osmium in one pass (all of Greece in memory: the kernel killed it, k3s3 choked), each with a limit
    assert 'osmconvert /data/greece.osm.pbf -b=' in fetch['args'][0] and '--hash-memory=400' in fetch['args'][0]
    assert 'osmium' not in fetch['args'][0].replace('osmium kept', '') and 'greece.osm.pbf.part' in fetch['args'][0]
    assert fetch['resources']['limits']['memory'] == '1Gi' and prep['resources']['limits']['memory'] == '2Gi'
    assert osrm['containers'][0]['args'][:3] == ['osrm-routed', '--algorithm', 'mld']
    conf = [d for d in docs if d['kind'] == 'ConfigMap'][0]['data']['config.yml']
    assert "host: 'osrm.routing.svc.cluster.local'" in conf and "port: '5000'" in conf
    # VROOM writes its access.log beside its config.yml: the ConfigMap copied into a folder it may write
    vroom = [d for d in docs if d['kind'] == 'Deployment' and d['metadata']['name'] == 'vroom'][0]['spec']['template']['spec']
    vols = {v['name']: v for v in vroom['volumes']}
    assert 'emptyDir' in vols['conf'] and vols['conf-src']['configMap'] == {'name': 'vroom-conf'}
    assert vroom['initContainers'][0]['command'][-1] == 'cp /conf-src/config.yml /conf/config.yml'
    assert {'name': 'conf', 'mountPath': '/conf'} in vroom['containers'][0]['volumeMounts']
    svc = [d for d in docs if d['kind'] == 'Service' and d['metadata']['name'] == 'vroom'][0]['spec']
    assert svc['type'] == 'LoadBalancer' and svc['ports'] == [{'port': 8400, 'targetPort': 3000}]
    assert 'http://vroom.routing.svc.cluster.local:8400' in text('k3s', 'mm-api.yaml')
    assert '$K apply -f "$HERE/routing.yaml"' in text('k3s', 'deploy.sh')
    assert 'for f in mm-api.yaml routing.yaml track-gw.yaml deploy.sh' in text('k3s', 'ship.sh')


def test_the_door_to_the_internet():
    """track-gw.yaml: only the page of the customer through (the paths, GET), a limit of requests, on the port 8500;
    deploy.sh applies it, ship.sh takes it; funnel.sh (forms1): Tailscale Funnel to it, after it answers"""
    docs = list(yaml.safe_load_all(text('k3s', 'track-gw.yaml')))
    conf = [d for d in docs if d['kind'] == 'ConfigMap'][0]['data']['default.conf']
    locs = re.findall(r'^\s*location (.+?) \{', conf, re.M)
    assert [x.strip() for x in locs] == ['= /track', '= /track/', '~ ^/web/(app\\.css|leaflet\\.css|leaflet\\.js|track\\.js)$',
                                         '~ "^/api/track/[0-9a-z]{32,48}$"', '/']
    assert conf.count('limit_except GET { deny all; }') == 3 and 'location / { return 404; }' in conf
    assert 'limit_req zone=all burst=40 nodelay;' in conf and 'proxy_set_header Authorization "";' in conf
    svc = [d for d in docs if d['kind'] == 'Service'][0]['spec']
    assert svc['type'] == 'LoadBalancer' and svc['ports'] == [{'port': 8500, 'targetPort': 8080}]
    assert '$K apply -f "$HERE/track-gw.yaml"' in text('k3s', 'deploy.sh')
    assert 'for f in mm-api.yaml routing.yaml track-gw.yaml deploy.sh' in text('k3s', 'ship.sh')
    f = text('k3s', 'funnel.sh')
    assert 'TARGET=${TRACK_TARGET:-http://192.168.178.211:8500}' in f and 'sudo tailscale funnel --bg "$TARGET"' in f
    assert f.index('"$TARGET/track/"') < f.index('install.sh')                    # the door first, then the internet
    subprocess.run(['bash', '-n', os.path.join(ROOT, 'k3s', 'funnel.sh')], check=True)
