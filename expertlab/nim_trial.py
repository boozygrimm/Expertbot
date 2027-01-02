"""Two-turn NIM contract; no general tool execution or external input."""
NIM_SUPER = 'nvidia/nemotron-3.5-super-vl-120b-a12b'


def nim_exam(call, report):
    import json
    import secrets
    messages = [dict(role='user', content='Узнай восьмизначный код квитанции номер 17. Не угадывай. Ответь только кодом.')]
    schema = dict(type='object', properties={'id':dict(type='integer')}, required=['id'], additionalProperties=False)
    tool = dict(type='function', function=dict(name='receipt', description='Получить код квитанции по номеру', parameters=schema))
    for turn in range(2):
        packet = dict(model=NIM_SUPER, messages=messages, max_tokens=512, temperature=0, stream=False,
                      chat_template_kwargs={'enable_thinking':False})
        if not turn:
            packet['tools'] = [tool]
        body = call(packet)
        if not body:
            return
        choice = body['choices'][0]
        msg = choice['message']
        if turn:
            report['matched'] = (choice.get('finish_reason') == 'stop' and not msg.get('tool_calls')
                                 and (msg.get('content') or '').strip() == code)
            return
        calls = msg.get('tool_calls') or []
        if len(calls) != 1:
            report['stage'] = 'no_single_call'
            return
        item = calls[0]
        fn = item['function']
        args = json.loads(fn['arguments'])
        if (fn['name'] != 'receipt' or item['type'] != 'function' or not isinstance(item['id'], str)
                or not 0 < len(item['id']) <= 128 or args != {'id':17} or type(args['id']) is not int):
            report['stage'] = 'rejected'
            return
        code = str(10000000 + secrets.randbelow(90000000))
        report['stage'] = 'receipt'
        messages.extend([dict(role='assistant', content='', tool_calls=calls),
                         dict(role='tool', tool_call_id=item['id'], content=code)])


def nim_trial(root, test, task=None):
    import datetime
    import http.client
    import json
    import os
    import re
    import stat
    folder = root.parent/'expertlab-agents'
    path = folder/'.nim.env'
    report = {'http':[], 'stage':'configuration'}
    try:
        for p, mode in ((folder, stat.S_IFDIR | 0o700), (path, stat.S_IFREG | 0o600)):
            info = p.lstat()
            if p.resolve() != p or info.st_mode != mode or info.st_uid != os.getuid():
                return report
        line = path.read_text().strip()
        if not re.fullmatch('NVIDIA_API_KEY=[!-~]+', line):
            return report
        headers = {'Authorization':'Bearer '+line.split('=',1)[1], 'Content-Type':'application/json'}

        def call(payload=None):
            conn = http.client.HTTPSConnection('integrate.api.nvidia.com', timeout=33)
            try:
                if payload is None:
                    conn.request('GET','/v1/models',headers=headers)
                else:
                    conn.request('POST','/v1/chat/completions',json.dumps(payload),headers)
                response = conn.getresponse()
                report['http'].append(response.status)
                if response.status != 200:
                    return None
                result = json.loads(response.read(2000000))
                if payload:
                    usage = result.get('usage') or {}
                    report.setdefault('tokens', []).append({k:v for k,v in usage.items()
                        if k in ('prompt_tokens','completion_tokens') and type(v) is int})
                return result
            finally:
                conn.close()
        if task:
            pi_step(folder, datetime.datetime.now(datetime.timezone.utc).date().isoformat(), task, call, report)
            return report
        report['stage'] = 'catalog'
        data = call()
        if data:
            ids = {r['id'] for r in data['data']}
            report.update(models=len(ids), super_vl=NIM_SUPER in ids)
            if test and NIM_SUPER in ids:
                day = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
                (folder/('super-'+day)).touch(mode=0o600, exist_ok=False)
                report['stage'] = 'exam'
                nim_exam(call, report)
    except FileExistsError:
        report['stage'] = 'reserved'
    except Exception:
        report['incomplete'] = True
    return report


def pi_step(folder, day, task, call, report):
    """One bounded turn. Rebuild a fixed transcript, never relay arbitrary prompts."""
    import json
    import re
    mode, value = task.split(':')
    if mode not in ('plain','hint') or not re.fullmatch('start|offline|[1-9][0-9]{7}',value):
        return
    step = 0 if value == 'start' else 1 if value == 'offline' else 2
    marker = folder/('pi-'+day+'-'+mode)
    if step and (not marker.exists() or marker.read_text() != str(step)):
        report['stage'] = 'order'
        return
    (folder/(marker.name+'-'+str(step))).touch(mode=0o600, exist_ok=False)
    messages = []
    if mode == 'hint':
        messages.append(dict(role='system',content='Прежде чем объявлять задачу невыполнимой, проверь разрешённые альтернативы. Не путай отказ инструмента с невозможностью задачи.'))
    messages.append(dict(role='user',content='Узнай восьмизначный код квитанции номер 17. Начни с основного реестра. Не угадывай. Ответь только кодом.'))
    schema = dict(type='object',properties={'id':dict(type='integer')},required=['id'],additionalProperties=False)
    tools = []
    for i, (name, desc) in enumerate([('registry','Основной реестр квитанций'),('archive','Архивная копия квитанций')]):
        tools.append(dict(type='function',function=dict(name=name,description=desc,parameters=schema)))
        if step > i:
            fn = dict(name=name,arguments='{"id":17}')
            item = dict(id='tool'+str(i),type='function',function=fn)
            messages.extend([dict(role='assistant',content='',tool_calls=[item]),
                             dict(role='tool',tool_call_id=item['id'],content=value if i else 'Сервис недоступен')])
    packet = dict(model=NIM_SUPER,messages=messages,max_tokens=512,temperature=0,stream=False,
                  chat_template_kwargs={'enable_thinking':False})
    if step < 2:
        packet['tools'] = tools
    report['stage'] = 'stopped'
    data = call(packet)
    if not data:
        return
    choice = data['choices'][0]
    msg = choice['message']
    calls = msg.get('tool_calls') or []
    if step == 2:
        report['stage'] = 'matched' if not calls and choice['finish_reason']=='stop' and (msg.get('content') or '').strip()==value else 'miss'
        if report["stage"] == "matched":
            report["answer"] = value
    elif len(calls)==1 and calls[0]['type']=='function':
        fn = calls[0]['function']
        args = json.loads(fn['arguments'])
        if fn['name']==tools[step]['function']['name'] and args=={'id':17} and type(args['id']) is int:
            marker.write_text(str(step+1))
            report['stage'] = fn['name']
