from test_storage_support import TemporaryLibrary
import unittest
from pathlib import Path
from unittest.mock import patch

import ai_skills
from app import Api, DEFAULT, validate_send_filter
from assistant_settings import assistant_instructions
from test_app import OfflinePromptTests, check_ui


class AISkillTests(OfflinePromptTests):
    def setUp(self):
        self.temp = TemporaryLibrary()
        self.root = Path(self.temp.name)
        self.api = Api(self.root)

    def tearDown(self):
        self.temp.cleanup()

    def test_preset_sync_distinguishes_submission_from_restore_failure(self):
        check_ui(self, """
  const options={mode:'standard',effort:'medium',speed:'default'};
  const preset=id=>({id,title:id,instruction:'',selection:{pid:'api',profile_id:null,model:id,options}});
  const state={active:'api',profiles:{api:{model:'new',options,profile_id:null}}};
  Object.assign(globalThis,{chatInputRevision:0,stashChatConversationDraft:()=>{},aiOptionsReady:()=>true,
    currentAI:()=>'api',currentAIModel:()=>'old',selectedAIOptions:()=>options,
    aiOptionLabel:(_,value)=>value,chatStatus:message=>messages.push(message)});
  stashAIWorkspaceView=renderAIQuickTools=()=>{};
  aiQuickTools.presets=['old','new'].map(preset);aiQuickTools.default_preset='old';
  aiQuickWorkspacePresets.set('draft','old');
  const select=$('aiQuickPreset');
  select.value='new';api={apply_ai_shortcut:async()=>{throw Error('missing profile');}};
  await applyAIQuickPreset();
  assert.equal(select.value,'old');assert.match(select.title,/old/);
  assert.match(messages.at(-1),/提交失败.*missing profile/);
  assert.deepEqual(aiRecentModels,[]);
  assert.ok(!select.disabled&&!$('aiQuickApply').disabled);
  const delayed=Promise.withResolvers();aiWorkspaceSaves.set('draft',delayed.promise);
  select.value='new';const pending=applyAIQuickPreset();
  ++aiWorkspaceRevision;aiWorkspaceId='image:another';select.value='';
  delayed.reject(Error('earlier save'));await pending;assert.equal(select.value,'');
  aiWorkspaceId='draft';++aiWorkspaceRevision;aiWorkspaceSaves.clear();
  select.value='new';api.apply_ai_shortcut=async()=>({default_preset:'new',state});
  restoreAIWorkspace=async()=>{throw Error('restore failed');};
  await applyAIQuickPreset();await aiQuickPresetChange;
  assert.equal(aiQuickTools.default_preset,'new');assert.equal(aiAssistantChoice.entry.model,'new');
  assert.deepEqual(aiRecentModels,[{pid:'api',entry:state.profiles.api}]);
  assert.equal(aiWorkspaceStates.get('draft'),state);assert.equal(aiQuickWorkspacePresets.get('draft'),'new');
  assert.match(messages.at(-1),/已提交.*界面恢复失败.*restore failed/);
  assert.ok(!aiQuickApplying&&!select.disabled);
""", 'ai-integrations.js', 'ai-workspaces.js', 'ai-quick-tools.js')

    def test_builtin_preserved_and_custom_skill_lifecycle(self):
        initial = self.api.ai_skills()
        self.assertEqual([item['id'] for item in initial['items']], ['manga_storyboard'])
        self.assertTrue(initial['items'][0]['builtin'])
        self.assertEqual(initial['enabled'], [])

        created = self.api.save_ai_skill('电影构图', '优先采用电影广角与前景景深', '镜头与景别')
        custom_id = created['skill_id']
        self.assertTrue(custom_id.startswith('custom:'))
        self.assertEqual(created['enabled'], [custom_id])
        self.assertEqual([item['title'] for item in created['items']], ['漫画分镜技巧', '电影构图'])

        edited = self.api.save_ai_skill('电影广角构图', '前景构图＋逆光立体感', '广角与景深', skill_id=custom_id)
        self.assertEqual(edited['skill_id'], custom_id)
        self.assertEqual(edited['items'][1]['description'], '广角与景深')

        renamed = self.api.rename_ai_skill(custom_id, '宽银幕分镜')
        self.assertEqual(renamed['items'][1]['title'], '宽银幕分镜')
        self.assertEqual(renamed['enabled'], [custom_id])

        renamed_builtin = self.api.rename_ai_skill('manga_storyboard', '条漫分镜助手')
        self.assertEqual(renamed_builtin['items'][0]['title'], '条漫分镜助手')
        self.assertTrue(renamed_builtin['items'][0]['builtin'])

        reloaded = Api(self.root).ai_skills()
        self.assertEqual([item['title'] for item in reloaded['items']], ['条漫分镜助手', '宽银幕分镜'])
        self.assertEqual(reloaded['enabled'], [custom_id])

        reverted = self.api.rename_ai_skill('manga_storyboard', '漫画分镜技巧')
        self.assertEqual(reverted['items'][0]['title'], '漫画分镜技巧')

        with self.assertRaisesRegex(ValueError, '同名'):
            self.api.save_ai_skill('宽银幕分镜', '重复名字')
        with self.assertRaisesRegex(ValueError, '不可修改'):
            self.api.save_ai_skill('漫画分镜技巧', '改写', skill_id='manga_storyboard')
        with self.assertRaisesRegex(ValueError, '不可删除'):
            self.api.delete_ai_skill('manga_storyboard')

        deleted = self.api.delete_ai_skill(custom_id)
        self.assertEqual([item['id'] for item in deleted['items']], ['manga_storyboard'])
        self.assertEqual(deleted['enabled'], [])

    def test_custom_skill_applied_in_assistant_ask_and_continuous(self):
        created = self.api.save_ai_skill('水彩光影', '保留透明水彩笔触与冷暖反差')
        cid = created['skill_id']
        prompt_text = assistant_instructions(self.api._store, advanced_enabled=True, skills=[cid, 'manga_storyboard'])
        self.assertIn('可选技能：水彩光影。', prompt_text)
        self.assertIn('保留透明水彩笔触与冷暖反差', prompt_text)
        self.assertIn(ai_skills.MANGA_STORYBOARD, prompt_text)

        context = {'positive': 'sky', 'negative': '', 'characters': [], 'readonly': {}, 'story': {}, 'character_limit': 6}
        with patch.object(self.api._ai, 'ask', return_value={'prompts': {'positive': 'sky', 'negative': '', 'characters': []}}) as mock_ask:
            self.api.ai_ask('p1', '加点水彩氛围', 'm1', context, 'default', [], 'req-1', budget_draft=DEFAULT, skills=[cid])
        self.assertEqual(mock_ask.call_args.args[-1], [cid])

        with self.assertRaisesRegex(ValueError, '不存在'):
            self.api.ai_ask('p1', '测试未知', 'm1', context, 'default', [], 'req-2', budget_draft=DEFAULT, skills=['custom:missing'])

        run = {
            'pid': 'p1', 'profile': {'id': 'p1'},
            'model': 'm1',
            'options': {},
            'skills': [cid],
            'filter': validate_send_filter(None),
            'config': {'use_image': False},
            'source_id': None,
        }
        with patch.object(self.api._ai, '_complete', return_value='{}') as mock_complete:
            self.api._continuous._complete(run, 'BASE', 'hello', {})
        self.assertIn('保留透明水彩笔触与冷暖反差', mock_complete.call_args.args[2])

        self.api.delete_ai_skill(cid)
        with patch.object(self.api._ai, '_complete', return_value='{}') as mock_complete_after_delete:
            self.api._continuous._complete(run, 'BASE', 'hello', {})
        self.assertEqual(mock_complete_after_delete.call_args.args[2], 'BASE')


if __name__ == '__main__':
    unittest.main()
