-- Run through the approved change tool on the primary with a single scoped key.
-- ARGV[1] is the exact previous value or "absent". ARGV[2] is the next percentage.
local key = 'om:rollout:apps-pages:v1'
local steps = { ['0'] = true, ['5'] = true, ['20'] = true, ['50'] = true, ['100'] = true }
if #KEYS ~= 1 or KEYS[1] ~= key or #ARGV ~= 2 or not steps[ARGV[2]] then
  return redis.error_reply('Invalid rollout arguments')
end
local current = redis.call('GET', key)
if (current or 'absent') ~= ARGV[1] then
  return redis.error_reply('Rollout changed. Read back and reconcile.')
end
local revision = 0
if current then
  local version, percent = current:match('^v1:([1-9]%d*):(%d+)$')
  if not version or #version > 10 or not steps[percent] or tonumber(version) >= 9999999999 then
    return redis.error_reply('Invalid current revision. Keep disabled and reconcile.')
  end
  revision = tonumber(version)
elseif ARGV[2] ~= '0' then
  return redis.error_reply('Initialize at zero.')
end
local updated = 'v1:' .. (revision + 1) .. ':' .. ARGV[2]
redis.call('SET', key, updated)
return updated
