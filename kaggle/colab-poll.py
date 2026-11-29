import re, time
t0 = time.time()
def rd(p):
    try:
        return open(p).read()
    except Exception:
        return ''
while time.time() < t0 + 270:
    f, v = rd('/content/flux.log'), rd('/content/vs.log')
    fu = re.findall(r'FLUX_PUBLIC_URL=(https://\S+)', f)
    vu = re.findall(r'VOICESTUDIO_PUBLIC_URL=(https://\S+)', v)
    if fu and vu:
        break
    time.sleep(10)
k = re.findall(r'VOICESTUDIO_KEY_GENERATED=(\S+)', v)
if k:
    open('/content/vskey.txt', 'w').write(k[-1])
print('flux url :', fu[-1] if fu else None)
print('voice url:', vu[-1] if vu else None)
print('key saved:', bool(k))
print('--- flux tail'); print('\n'.join(f.strip().splitlines()[-4:])[:500])
print('--- voice tail'); print('\n'.join(re.sub(r'KEY_GENERATED=\S+', 'KEY_GENERATED=***', v).strip().splitlines()[-4:])[:500])
