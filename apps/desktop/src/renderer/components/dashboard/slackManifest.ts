/**
 * Settings to paste into Slack's "From a manifest" page, so nobody has to pick
 * permissions one by one. Same content as buildSlackManifest() in upstream's
 * extensions/slack/src/setup-shared.ts, which the app cannot import.
 */
export const SLACK_MANIFEST = JSON.stringify(
  {
    display_information: { name: 'OpenClaw', description: 'OpenClaw app for OpenClaw' },
    features: {
      bot_user: { display_name: 'OpenClaw', always_online: true },
      app_home: { home_tab_enabled: true, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      agent_view: {
        agent_description: 'OpenClaw connects Slack Agent View conversations to OpenClaw agents.',
        suggested_prompts: [
          { title: 'What can you do?', message: 'What can you help me with?' },
          { title: 'Summarize this channel', message: 'Summarize the recent activity in this channel.' },
          { title: 'Draft a reply', message: 'Help me draft a reply.' },
        ],
      },
      slash_commands: [{ command: '/openclaw', description: 'Send a message to OpenClaw', should_escape: false }],
    },
    oauth_config: {
      scopes: {
        bot: [
          'app_mentions:read',
          'assistant:write',
          'channels:history',
          'channels:manage',
          'channels:read',
          'channels:write.invites',
          'chat:write',
          'commands',
          'emoji:read',
          'files:read',
          'files:write',
          'groups:history',
          'groups:read',
          'im:history',
          'im:read',
          'im:write',
          'mpim:history',
          'mpim:read',
          'mpim:write',
          'pins:read',
          'pins:write',
          'reactions:read',
          'reactions:write',
          'usergroups:read',
          'users:read',
        ],
      },
    },
    settings: {
      socket_mode_enabled: true,
      event_subscriptions: {
        bot_events: [
          'app_home_opened',
          'app_mention',
          'app_context_changed',
          'agent_session_stopped',
          'agent_session_title_changed',
          'channel_rename',
          'member_joined_channel',
          'member_left_channel',
          'message.channels',
          'message.groups',
          'message.im',
          'message.mpim',
          'pin_added',
          'pin_removed',
          'reaction_added',
          'reaction_removed',
        ],
      },
    },
  },
  null,
  2,
)
