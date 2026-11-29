import subprocess, urllib.request, time
B = 'https://raw.githubusercontent.com/abdulkarimtaji33/videogenerator/main/kaggle/'
for a, b in (('flux-server.sh', 'f.sh'), ('voicestudio-server.sh', 'v.sh')):
    urllib.request.urlretrieve(B + a, '/content/' + b)
for s, l in (('f.sh', 'flux.log'), ('v.sh', 'vs.log')):
    subprocess.Popen(['bash', '/content/' + s], stdout=open('/content/' + l, 'w'), stderr=subprocess.STDOUT, start_new_session=True)
print('started', time.strftime('%H:%M:%S'))
print(subprocess.run('nvidia-smi --query-gpu=name,compute_cap,memory.total --format=csv,noheader', shell=True, capture_output=True, text=True).stdout)
