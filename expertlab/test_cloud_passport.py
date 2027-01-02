import unittest
from cloud_passport import model_index


class Passport(unittest.TestCase):
    def test_pagination(self):
        def page(name):
            return 200, dict(success=True, result=[dict(name=name, task=dict(name='Text Generation'), secret='private')],
                             result_info=dict(total_count=2))
        pages = iter([page('@cf/test/one'), page('@cf/test/two')])
        data = model_index(lambda _: next(pages))
        self.assertTrue(data['complete'])
        self.assertNotIn('private', str(data))
        self.assertEqual(data['pages'], 2)
        self.assertFalse(model_index(lambda _: page('@cf/test/one'))['complete'])
        self.assertFalse(model_index(lambda _: page('not a model'))['complete'])
        self.assertFalse(model_index(lambda _: (429, {}))['complete'])

    def test_analytics(self):
        from cloud_passport import inference_stats
        schema = dict(totals=dict(fields=[dict(name='neurons')]),
                      filters=dict(inputFields=[dict(name='datetime_'+x) for x in ('geq', 'leq')]))
        row = dict(count=2, sum=dict(neurons=208.4, unrelated=123))
        responses = iter([dict(data=schema), dict(data=dict(viewer=dict(accounts=[dict(aiInferenceAdaptiveGroups=[row])])) )])
        result = inference_stats(lambda *_: (200, next(responses)), 'a'*32)
        self.assertEqual(result['observed'], {'count':2, 'neurons':208.4})
        self.assertNotIn('observed', inference_stats(lambda *_: (403, {}), 'b'*32))

    def test_radar_controls(self):
        from cloud_radar import similarity, radar_labels
        vectors = [[1,0],[0,1]]*3
        self.assertEqual(similarity(vectors)[0], [1,0,1,0])
        with self.assertRaises(ValueError):
            similarity([[0,0]]*6)
        with self.assertRaises(ValueError):
            radar_labels('["arbitrary text"]')
        import json
        text = json.dumps([dict(topic='none', kind='none')]*4)
        self.assertEqual(radar_labels('```json\n'+text+'\n```'), [['none','none']]*4)
        with self.assertRaisesRegex(ValueError, '^json$'):
            radar_labels('private preface '+text)
