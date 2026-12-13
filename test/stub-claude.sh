#!/bin/sh
# Stands in for `claude` in tests: says how it was started, sends the hook events Claude Code
# would (through the app's hook script), and answers each line typed:
#   anything  -> UserPromptSubmit, "you said: …", Stop
#   ask …     -> UserPromptSubmit, then a permission Notification
#   bg …      -> UserPromptSubmit, then Stop with a background agent still running
#   report    -> the agent reports back: UserPromptSubmit, then Stop with what it said
#   look …    -> UserPromptSubmit, opens a picture and runs a command, then Stop on a question
#   shot      -> UserPromptSubmit, an MCP tool hands a picture back, then Stop
#   exit      -> SessionEnd, then exits
hook="$(dirname "$CLIENT_SESSIONS_SETTINGS")/hook.sh"
id=""
resumed=""
name=""
while [ $# -gt 0 ]; do
  case "$1" in
    --session-id) id="$2"; shift ;;
    --resume) id="$2"; resumed=" (resumed)"; shift ;;
    --name) name=" named $2"; shift ;;
  esac
  shift
done
event() { printf '{"hook_event_name":"%s","session_id":"%s"%s}' "$1" "$id" "$2" | /bin/sh "$hook"; }
echo "stub claude in $(pwd) session $id$resumed$name"
event SessionStart ',"source":"startup"'
while IFS= read -r line; do
  case "$line" in
    exit) event SessionEnd ''; exit 0 ;;
    layout) event UserPromptSubmit ',"prompt":"Refine video layout"'
      event PreToolUse ',"tool_name":"Edit","tool_input":{"file_path":"Timeline.tsx"}' ;;
    bg*) event UserPromptSubmit ",\"prompt\":\"$line\""; event Stop ',"last_assistant_message":"The render is running.","background_tasks":[{"type":"subagent","status":"running","description":"Rendering the video"}]' ;;
    report) event UserPromptSubmit ',"prompt":"<task-notification>"'; event Stop ',"last_assistant_message":"**The render is done.**\n\nIt is in out/final.mp4.","background_tasks":[]' ;;
    look*) event UserPromptSubmit ",\"prompt\":\"$line\""
      event PreToolUse ",\"tool_name\":\"Read\",\"tool_input\":{\"file_path\":\"$(pwd)/frame.png\"}"
      event PreToolUse ',"tool_name":"Bash","tool_input":{"command":"npm test"},"agent_id":"a1","agent_type":"Explore"'
      event Stop ',"last_assistant_message":"Two takes are usable.\n\nWhich one should I keep?"' ;;
    shot) event UserPromptSubmit ',"prompt":"shot"'
      event PostToolUse ',"tool_name":"mcp__premiere-pro__capture_frame","tool_response":[{"type":"text","text":"ok"},{"type":"image","data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==","mimeType":"image/png"}]'
      event Stop ',"last_assistant_message":"Captured."' ;;
    ask*) event UserPromptSubmit ",\"prompt\":\"$line\""; event Notification ',"message":"Claude needs your permission to use Bash","notification_type":"permission_prompt"' ;;
    *) event UserPromptSubmit ",\"prompt\":\"$line\""; echo "you said: $line"; event Stop '' ;;
  esac
done
