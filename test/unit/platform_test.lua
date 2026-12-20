-- tex8web.mk4 on Windows: an error, and an exit before any build step
local mk4 = (arg[0]:match("^(.*)/") or ".") .. "/../../tex8web.mk4"

return {
  ["tex8web.mk4 stops on Windows"] = function()
    local saved_type, saved_exit = os.type, os.exit
    os.type = "windows"
    os.exit = function(code) error({exit = code}) end
    local ok, err = pcall(dofile, mk4)
    os.type, os.exit = saved_type, saved_exit
    check(not ok and type(err) == "table", "tex8web.mk4 did not exit: " .. tostring(err))
    equal(err.exit, 1)
    equal(logged, {"error: tex8web runs on macOS and Linux, not on Windows"})
  end,
}
