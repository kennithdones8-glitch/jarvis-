import json, sys, os, urllib.request
op = urllib.request.build_opener(); op.addheaders = [("User-Agent", "asset-fetch/1.0")]; urllib.request.install_opener(op)
aid, res = sys.argv[1], sys.argv[2]
d = json.load(urllib.request.urlopen(f"https://api.polyhaven.com/files/{aid}"))
g = d['gltf'][res]['gltf']
os.makedirs(aid, exist_ok=True)
def get(url, path):
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    urllib.request.urlretrieve(url, path)
get(g['url'], f"{aid}/{os.path.basename(g['url'])}")
base = g['url'].rsplit('/', 1)[0]
for k, v in g.get('include', {}).items():
    get(v['url'], f"{aid}/{k}")
print(aid, 'ok')
