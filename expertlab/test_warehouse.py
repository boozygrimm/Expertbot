import sqlite3
import unittest
from unittest.mock import Mock

import warehouse


class Warehouse(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.chat = dict(id=-321,type='channel',title='Круги Бендера')
        self.reads = [self.chat,dict(id=9),dict(status='administrator',can_post_messages=True),dict(id=12,type='private')]
        self.stored = dict(chat=self.chat,message_id=41)

    def deliver(self,call):
        return warehouse.roundtrip(self.db,call,-321,12,'fixture','rich',{'image':1})

    def test_private_copy_without_upload_twice(self):
        call = Mock(side_effect=self.reads+[self.stored,dict(message_id=52)]+self.reads)
        for _ in range(2):
            self.assertEqual(self.deliver(call),dict(stored=41,copied=52,private=True))
        self.assertEqual(call.call_args_list[4].args[0],'sendRichMessage')
        self.assertEqual(call.call_args_list[5].args,('copyMessage',dict(chat_id=12,from_chat_id=-321,message_id=41,disable_notification='true')))
        self.assertEqual(call.call_count,10)

    def test_ambiguous_copy_never_retried(self):
        call = Mock(side_effect=self.reads+[self.stored,TimeoutError()]+self.reads)
        with self.assertRaises(TimeoutError):
            self.deliver(call)
        self.assertEqual(self.deliver(call)['error'],'copy_unknown')

    def test_public_or_wrong_channel_refused(self):
        for change in (dict(username='alcocoola'),dict(title='не тот'),dict(has_protected_content=True)):
            call = Mock(side_effect=[self.chat|change])
            self.assertIn('error',self.deliver(call))
            self.assertEqual(call.call_count,1)

    def test_lost_storage_receipt(self):
        call = Mock(side_effect=self.reads+[TimeoutError()]+self.reads)
        with self.assertRaises(TimeoutError):
            self.deliver(call)
        self.assertEqual(self.deliver(call)['error'],'storage_unknown')

    def test_permissions_and_recipient(self):
        for reads in (self.reads[:2]+[dict(status='member')],
                      self.reads[:3]+[dict(id=12,type='group')]):
            self.assertIn('error',self.deliver(Mock(side_effect=reads)))
