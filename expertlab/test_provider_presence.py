from pathlib import Path
import tempfile
import unittest
from provider_presence import provider_flags, PROVIDER_FIELDS


class PresenceTest(unittest.TestCase):
    def test_private_only(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d).resolve()/'.env'
            path.write_text('GROQ_KEYS=fake\nUNKNOWN=fake\nGEMINI_KEYS= ,\n')
            path.chmod(0o600)
            flags = provider_flags(path)
            self.assertEqual(provider_flags(path, pool=True)["gemini_unique"], 0)
            path.write_text("GEMINI_KEYS=a,b, a,,b\n")
            self.assertEqual(provider_flags(path, pool=True)["gemini_unique"], 2)
            self.assertEqual(flags, {k:k=='GROQ_KEYS' for k in PROVIDER_FIELDS})
            link = path.parent/'link'
            link.symlink_to(path)
            self.assertIsNone(provider_flags(link))
            path.chmod(0o644)
            self.assertIsNone(provider_flags(path))

    def test_lab_route(self):
        from unittest.mock import patch
        import paper_control
        import json, base64, os
        item = dict(operation='providers', sha='a'*40, reply='test')
        payload = 'paper:'+base64.b64encode(json.dumps(item).encode()).decode()
        with patch.dict(os.environ, GITHUB_SHA=item['sha'], GITHUB_RUN_ID='1', LAB_ID='x', LAB_KEY='y'), \
                patch.object(paper_control.verify_vm, 'execute', return_value=('running','{}')) as exe, \
                patch.object(paper_control.letter,'encrypt'), patch.object(paper_control.letter,'publish'):
            paper_control.relay(payload)
            code = exe.call_args.args[2]
            self.assertTrue(exe.call_args.kwargs['paper'])
            self.assertIn("lab=provider_flags(BASE/'.env', pool=True)", code)
            compile(code, '<lab>', 'exec')

    def test_raw_catalog_distinguishes_missing_from_filtered(self):
        from provider_trial import router_report
        rows = [dict(id='a/b:free', pricing=dict(prompt='0',completion=0),
                     architecture=dict(input_modalities=['text','image'],output_modalities=['text']))]
        rows += [dict(rows[0],id='c/d:free',pricing=dict(prompt=0,completion=1))]
        result = router_report(rows, ['c/d:free','e/f:free'])
        self.assertEqual(result['listed'], {'c/d:free':True, 'e/f:free':False})
        self.assertEqual(result['candidates'], [dict(model='a/b:free',vision=True)])

    def test_router_zero_price(self):
        from router_trial import packet
        body = packet('test')
        self.assertTrue(body['model'].endswith(':free'))
        self.assertEqual(body['provider'], dict(allow_fallbacks=False,max_price=dict(prompt=0,completion=0,request=0)))

    def test_catalog_deduplicates_and_rejects_trials(self):
        from catalog_screen import screen
        p = dict(id='a',department='01-text',tier='renewable',api_base='fixture',
                 openai_compatible=True,card_required=False)
        rows = [p, p, dict(p,tier='trial',api_base='other'), dict(p,card_required=True,api_base='third')]
        report = [dict(id='a',api_base='fixture',api_models_count=3)]
        self.assertEqual(screen(rows,report)['candidate_bases'],1)
        self.assertEqual(screen(rows,report)['reported_models'],1)
        self.assertEqual(screen(rows,[dict(report[0],api_base='wrong')])['reported_models'],0)
