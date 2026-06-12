local ApiClient = require(script.Parent.ApiClient)
local Components = require(script.Parent.Components)
local Diff = require(script.Parent.Diff)

local BASE_URL = "http://127.0.0.1:32145/v1"
local POLL_SECONDS = 1
local modes = {
	{ id = "generate", label = "Generate" },
	{ id = "fix", label = "Fix" },
	{ id = "plan", label = "Plan" },
	{ id = "explain", label = "Explain File" },
	{ id = "explain_feature", label = "Explain Feature" },
}

local token = plugin:GetSetting("RobloxCodexAssistantToken")
local api = ApiClient.new(BASE_URL, token)
local currentOperationId = nil
local currentRecord = nil
local currentModeIndex = 1
local currentDiffSections = {}
local currentDiffIndex = 1

local toolbar = plugin:CreateToolbar("Roblox Codex Assistant")
local openButton = toolbar:CreateButton("Open Assistant", "Open Roblox Codex Assistant", "rbxassetid://4458901886")
local widgetInfo = DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Right, false, false, 620, 780, 440, 520)
local widget = plugin:CreateDockWidgetPluginGui("RobloxCodexAssistantStudioAlpha", widgetInfo)
widget.Title = "Roblox Codex Assistant"

local container = Components.container(widget)
Components.heading(container, "Connection")
local statusLabel = Components.label(container, "Not connected. Start `roblox-codex-assistant serve`.", { muted = true })
local pairBox = Components.box(container, "Six-digit pairing code", 34)
local pairButton = Components.button(container, "Pair with Local Assistant")

Components.heading(container, "New Operation")
local modeButton = Components.button(container, "Mode: Generate", "secondary")
local fileBox = Components.box(container, "File path for Explain File mode", 34)
fileBox.Visible = false
local promptBox = Components.box(container, "Describe a feature, bug, plan, or feature to explain...", 110)
local startButton = Components.button(container, "Start Operation")
local cancelButton = Components.button(container, "Cancel Current Operation", "danger")

Components.heading(container, "Operation Progress")
local phaseLabel = Components.label(container, "No active operation.", { muted = true })
local contextLabel = Components.label(container, "Context statistics will appear here.", { muted = true })
local relatedBox = Components.box(container, "Related files", 105, true)
local changedBox = Components.box(container, "Changed files", 105, true)

Components.heading(container, "Dependency Approval")
local dependencyLabel = Components.label(container, "No dependency proposal.", { muted = true })
local dependencyRow = Components.row(container)
local dependencyApprove = Components.button(dependencyRow, "Approve Package")
local dependencyReject = Components.button(dependencyRow, "Reject Package", "danger")
Components.setHalfWidth(dependencyApprove)
Components.setHalfWidth(dependencyReject)

Components.heading(container, "Review")
local findingsBox = Components.box(container, "Safety and validation results", 170, true)
Components.heading(container, "Codex Output")
local outputBox = Components.box(container, "Plans, explanations, and Codex summaries appear here.", 190, true)
local diffFileButton = Components.button(container, "Diff: no file selected", "secondary")
local diffLabel = Components.label(container, "", {
	font = Enum.Font.Code,
	size = 13,
	height = 180,
	richText = true,
	wrapped = false,
})
local reviewRow = Components.row(container)
local acceptButton = Components.button(reviewRow, "Accept Changes")
local revertButton = Components.button(reviewRow, "Revert Changes", "danger")
Components.setHalfWidth(acceptButton)
Components.setHalfWidth(revertButton)

Components.heading(container, "History")
local historyButton = Components.button(container, "Refresh History", "secondary")
local historyBox = Components.box(container, "Recent operation IDs", 130, true)
local operationIdBox = Components.box(container, "Operation ID to load", 34)
local loadButton = Components.button(container, "Load Operation Details", "secondary")

local function call(method, path, body)
	return api:request(method, path, body)
end

local function linesForFiles(files)
	local lines = {}
	for _, file in ipairs(files or {}) do
		table.insert(lines, "- " .. tostring(file.status or "") .. " " .. tostring(file.path))
	end
	return #lines > 0 and table.concat(lines, "\n") or "(none)"
end

local function findingsText(record)
	local lines = { "Safety:" }
	for _, finding in ipairs((record.safetyReport and record.safetyReport.findings) or {}) do
		table.insert(lines, "- [" .. tostring(finding.severity) .. "] " .. tostring(finding.message))
	end
	if #lines == 1 then
		table.insert(lines, "- no findings")
	end
	table.insert(lines, "")
	table.insert(lines, "Validation:")
	for _, result in ipairs((record.validationReport and record.validationReport.results) or {}) do
		table.insert(lines, "- " .. tostring(result.name) .. ": " .. tostring(result.status) .. " - " .. tostring(result.message))
	end
	return table.concat(lines, "\n")
end

local function showDiffSection()
	local section = currentDiffSections[currentDiffIndex]
	diffFileButton.Text = section and ("Diff " .. currentDiffIndex .. "/" .. #currentDiffSections .. ": " .. section.title) or "Diff: no file selected"
	diffLabel.Text = section and Diff.colorize(section.text) or ""
end

local function render(record)
	currentRecord = record
	currentOperationId = record.id
	statusLabel.Text = "Operation " .. tostring(record.id) .. " - " .. tostring(record.status)
	phaseLabel.Text = tostring(record.phaseMessage or record.status)
	local stats = record.contextStats
	contextLabel.Text = stats and string.format(
		"Context: %d selected files, %d chars, %d cache hits, %d refreshed",
		stats.selectedFileCount or 0,
		stats.totalCharacters or 0,
		stats.cacheHits or 0,
		stats.cacheMisses or 0
	) or "Context statistics unavailable."
	local related = {}
	for _, file in ipairs(record.relatedFiles or {}) do
		table.insert(related, "- " .. tostring(file.path) .. " (" .. tostring(file.reason) .. ")")
	end
	relatedBox.Text = #related > 0 and table.concat(related, "\n") or "(none)"
	changedBox.Text = linesForFiles(record.changedFiles)
	findingsBox.Text = findingsText(record)
	outputBox.Text = record.codexOutput or "(no output yet)"
	local proposal = record.dependencyProposal
	dependencyLabel.Text = proposal and (
		tostring(proposal.package) .. "@" .. tostring(proposal.version) .. "\n"
		.. tostring(proposal.reason) .. "\nStatus: " .. tostring(proposal.status)
	) or "No dependency proposal."
	currentDiffSections = Diff.sections(record.diff)
	currentDiffIndex = 1
	showDiffSection()
end

local function poll(operationId)
	task.spawn(function()
		while currentOperationId == operationId do
			local ok, record = pcall(call, "GET", "/operations/" .. operationId)
			if not ok then
				statusLabel.Text = "Polling failed: " .. tostring(record)
				return
			end
			render(record)
			if record.status ~= "scanning" and record.status ~= "running_codex" and record.status ~= "validating" then
				return
			end
			task.wait(POLL_SECONDS)
		end
	end)
end

openButton.Click:Connect(function()
	widget.Enabled = not widget.Enabled
end)

pairButton.Activated:Connect(function()
	local ok, result = pcall(call, "POST", "/pair", { code = pairBox.Text })
	if ok then
		token = result.token
		api:setToken(token)
		plugin:SetSetting("RobloxCodexAssistantToken", token)
		statusLabel.Text = "Connected to local assistant."
	else
		statusLabel.Text = "Pairing failed: " .. tostring(result)
	end
end)

modeButton.Activated:Connect(function()
	currentModeIndex = currentModeIndex % #modes + 1
	local mode = modes[currentModeIndex]
	modeButton.Text = "Mode: " .. mode.label
	fileBox.Visible = mode.id == "explain"
end)

startButton.Activated:Connect(function()
	local mode = modes[currentModeIndex].id
	local requestText = mode == "explain" and fileBox.Text or promptBox.Text
	local ok, record = pcall(call, "POST", "/operations", {
		task = mode,
		request = requestText,
		file = mode == "explain" and fileBox.Text or nil,
	})
	if ok then
		render(record)
		poll(record.id)
	else
		statusLabel.Text = "Could not start operation: " .. tostring(record)
	end
end)

cancelButton.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(call, "POST", "/operations/" .. currentOperationId .. "/cancel")
		if ok then render(record) end
	end
end)

dependencyApprove.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(call, "POST", "/operations/" .. currentOperationId .. "/dependency/approve")
		if ok then
			render(record)
			poll(record.id)
		else
			statusLabel.Text = "Dependency approval failed: " .. tostring(record)
		end
	end
end)

dependencyReject.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(call, "POST", "/operations/" .. currentOperationId .. "/dependency/reject")
		if ok then render(record) end
	end
end)

acceptButton.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(call, "POST", "/operations/" .. currentOperationId .. "/accept")
		if ok then render(record) else statusLabel.Text = "Accept failed: " .. tostring(record) end
	end
end)

revertButton.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(call, "POST", "/operations/" .. currentOperationId .. "/revert")
		if ok then render(record) else statusLabel.Text = "Revert failed: " .. tostring(record) end
	end
end)

diffFileButton.Activated:Connect(function()
	if #currentDiffSections > 0 then
		currentDiffIndex = currentDiffIndex % #currentDiffSections + 1
		showDiffSection()
	end
end)

historyButton.Activated:Connect(function()
	local ok, records = pcall(call, "GET", "/history")
	if not ok then
		statusLabel.Text = "History failed: " .. tostring(records)
		return
	end
	local lines = {}
	for _, record in ipairs(records) do
		table.insert(lines, tostring(record.id) .. "  " .. tostring(record.status) .. "  " .. tostring(record.task))
	end
	historyBox.Text = #lines > 0 and table.concat(lines, "\n") or "(empty)"
end)

loadButton.Activated:Connect(function()
	local ok, record = pcall(call, "GET", "/operations/" .. operationIdBox.Text)
	if ok then render(record) else statusLabel.Text = "Load failed: " .. tostring(record) end
end)

task.spawn(function()
	local ok, health = pcall(call, "GET", "/health")
	if ok then
		statusLabel.Text = health.paired and "Connected to local assistant." or "Backend online; enter pairing code."
	end
end)
