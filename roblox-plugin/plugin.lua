-- Roblox Codex Assistant Studio client.
-- All code generation, file changes, validation, and approval logic runs in the
-- local Node.js backend bound to 127.0.0.1. This plugin never edits DataModel.

local HttpService = game:GetService("HttpService")

local BASE_URL = "http://127.0.0.1:32145/v1"
local POLL_SECONDS = 1
local token = plugin:GetSetting("RobloxCodexAssistantToken")
local currentOperationId = nil
local currentMode = "generate"
local modes = { "generate", "fix", "plan", "explain" }
local modeIndex = 1

local toolbar = plugin:CreateToolbar("Roblox Codex Assistant")
local openButton = toolbar:CreateButton("Open Assistant", "Open Roblox Codex Assistant", "rbxassetid://4458901886")
local widgetInfo = DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Right, false, false, 560, 720, 420, 460)
local widget = plugin:CreateDockWidgetPluginGui("RobloxCodexAssistantWidgetV2", widgetInfo)
widget.Title = "Roblox Codex Assistant"

local container = Instance.new("ScrollingFrame")
container.BackgroundColor3 = Color3.fromRGB(30, 30, 34)
container.BorderSizePixel = 0
container.CanvasSize = UDim2.new()
container.AutomaticCanvasSize = Enum.AutomaticSize.Y
container.ScrollBarThickness = 8
container.Size = UDim2.fromScale(1, 1)
container.Parent = widget

local padding = Instance.new("UIPadding")
padding.PaddingTop = UDim.new(0, 12)
padding.PaddingRight = UDim.new(0, 12)
padding.PaddingBottom = UDim.new(0, 12)
padding.PaddingLeft = UDim.new(0, 12)
padding.Parent = container

local layout = Instance.new("UIListLayout")
layout.Padding = UDim.new(0, 8)
layout.SortOrder = Enum.SortOrder.LayoutOrder
layout.Parent = container

local function createLabel(text, height)
	local label = Instance.new("TextLabel")
	label.BackgroundTransparency = 1
	label.Font = Enum.Font.Code
	label.Text = text
	label.TextColor3 = Color3.fromRGB(230, 230, 235)
	label.TextSize = 14
	label.TextWrapped = true
	label.TextXAlignment = Enum.TextXAlignment.Left
	label.Size = UDim2.new(1, 0, 0, height or 28)
	label.AutomaticSize = Enum.AutomaticSize.Y
	label.Parent = container
	return label
end

local function createButton(text)
	local button = Instance.new("TextButton")
	button.BackgroundColor3 = Color3.fromRGB(55, 95, 170)
	button.BorderSizePixel = 0
	button.Font = Enum.Font.SourceSansSemibold
	button.Text = text
	button.TextColor3 = Color3.new(1, 1, 1)
	button.TextSize = 15
	button.Size = UDim2.new(1, 0, 0, 34)
	button.Parent = container
	return button
end

local function createBox(placeholder, height)
	local box = Instance.new("TextBox")
	box.BackgroundColor3 = Color3.fromRGB(42, 42, 48)
	box.BorderSizePixel = 0
	box.ClearTextOnFocus = false
	box.Font = Enum.Font.Code
	box.MultiLine = height > 40
	box.PlaceholderText = placeholder
	box.Text = ""
	box.TextColor3 = Color3.fromRGB(235, 235, 240)
	box.TextSize = 14
	box.TextWrapped = true
	box.TextXAlignment = Enum.TextXAlignment.Left
	box.TextYAlignment = Enum.TextYAlignment.Top
	box.Size = UDim2.new(1, 0, 0, height)
	box.Parent = container
	return box
end

local title = createLabel("Local assistant connection", 24)
title.Font = Enum.Font.SourceSansBold
title.TextSize = 18

local statusLabel = createLabel("Not connected. Start `roblox-codex-assistant serve`.", 36)
local pairBox = createBox("Six-digit pairing code", 34)
local pairButton = createButton("Pair with Local Assistant")
local modeButton = createButton("Mode: generate")
local fileBox = createBox("File path for explain mode", 34)
fileBox.Visible = false
local promptBox = createBox("Describe a feature, bug, or question...", 110)
local sendButton = createButton("Start Operation")
local cancelButton = createButton("Cancel Current Operation")
local diffLabel = createLabel("Diff and operation details", 24)
diffLabel.Font = Enum.Font.SourceSansBold
local resultBox = createBox("Operation output will appear here.", 280)
resultBox.TextEditable = false
resultBox.TextWrapped = false
resultBox.TextXAlignment = Enum.TextXAlignment.Left
resultBox.TextYAlignment = Enum.TextYAlignment.Top
local richDiff = createLabel("", 100)
richDiff.Font = Enum.Font.Code
richDiff.RichText = true
richDiff.TextSize = 13
richDiff.TextYAlignment = Enum.TextYAlignment.Top
local acceptButton = createButton("Accept Changes")
local revertButton = createButton("Revert Changes")
local operationIdBox = createBox("Operation ID to inspect", 34)
local loadOperationButton = createButton("Load Operation Details")
local historyButton = createButton("Refresh History")

local function request(method, path, body)
	local headers = { ["Content-Type"] = "application/json" }
	if token then
		headers.Authorization = "Bearer " .. token
	end
	local response = HttpService:RequestAsync({
		Url = BASE_URL .. path,
		Method = method,
		Headers = headers,
		Body = body and HttpService:JSONEncode(body) or nil,
	})
	local decoded = nil
	pcall(function()
		decoded = HttpService:JSONDecode(response.Body)
	end)
	if not response.Success then
		error(decoded and decoded.error or ("Request failed: " .. response.StatusCode))
	end
	return decoded
end

local function formatFindings(record)
	local lines = {
		"Operation: " .. tostring(record.id),
		"Status: " .. tostring(record.status),
		"Task: " .. tostring(record.task),
		"",
		"Changed files:",
	}
	for _, file in ipairs(record.changedFiles or {}) do
		table.insert(lines, "- " .. file.status .. " " .. file.path)
	end
	table.insert(lines, "")
	table.insert(lines, "Safety:")
	for _, finding in ipairs((record.safetyReport and record.safetyReport.findings) or {}) do
		table.insert(lines, "- [" .. finding.severity .. "] " .. finding.message)
	end
	table.insert(lines, "")
	table.insert(lines, "Validation:")
	for _, validation in ipairs((record.validationReport and record.validationReport.results) or {}) do
		table.insert(lines, "- " .. validation.name .. ": " .. validation.status .. " - " .. validation.message)
	end
	if record.codexOutput and record.codexOutput ~= "" then
		table.insert(lines, "")
		table.insert(lines, "Codex output:")
		table.insert(lines, record.codexOutput)
	end
	return table.concat(lines, "\n")
end

local function escapeRichText(text)
	return text:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;")
end

local function colorizeDiff(diff)
	local lines = {}
	for line in string.gmatch(diff or "", "[^\r\n]+") do
		local color = "#d7d7dc"
		if string.sub(line, 1, 1) == "+" and string.sub(line, 1, 3) ~= "+++" then
			color = "#82d982"
		elseif string.sub(line, 1, 1) == "-" and string.sub(line, 1, 3) ~= "---" then
			color = "#ef8585"
		elseif string.sub(line, 1, 2) == "@@" then
			color = "#81b8ef"
		end
		table.insert(lines, '<font color="' .. color .. '">' .. escapeRichText(line) .. "</font>")
	end
	return table.concat(lines, "\n")
end

local function pollOperation(operationId)
	task.spawn(function()
		while currentOperationId == operationId do
			local ok, record = pcall(request, "GET", "/operations/" .. operationId)
			if not ok then
				statusLabel.Text = "Polling failed: " .. tostring(record)
				return
			end
			statusLabel.Text = "Operation status: " .. tostring(record.status)
			resultBox.Text = formatFindings(record)
			richDiff.Text = colorizeDiff(record.diff)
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
	local ok, response = pcall(request, "POST", "/pair", { code = pairBox.Text })
	if ok then
		token = response.token
		plugin:SetSetting("RobloxCodexAssistantToken", token)
		statusLabel.Text = "Connected to local assistant."
	else
		statusLabel.Text = "Pairing failed: " .. tostring(response)
	end
end)

modeButton.Activated:Connect(function()
	modeIndex = modeIndex % #modes + 1
	currentMode = modes[modeIndex]
	modeButton.Text = "Mode: " .. currentMode
	fileBox.Visible = currentMode == "explain"
end)

sendButton.Activated:Connect(function()
	local requestText = promptBox.Text
	if currentMode == "explain" then
		requestText = fileBox.Text
	end
	local ok, record = pcall(request, "POST", "/operations", {
		task = currentMode,
		request = requestText,
		file = currentMode == "explain" and fileBox.Text or nil,
	})
	if ok then
		currentOperationId = record.id
		statusLabel.Text = "Operation started: " .. record.id
		pollOperation(record.id)
	else
		statusLabel.Text = "Could not start operation: " .. tostring(record)
	end
end)

cancelButton.Activated:Connect(function()
	if currentOperationId then
		pcall(request, "POST", "/operations/" .. currentOperationId .. "/cancel")
	end
end)

acceptButton.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(request, "POST", "/operations/" .. currentOperationId .. "/accept")
		statusLabel.Text = ok and "Changes accepted." or ("Accept failed: " .. tostring(record))
	end
end)

revertButton.Activated:Connect(function()
	if currentOperationId then
		local ok, record = pcall(request, "POST", "/operations/" .. currentOperationId .. "/revert")
		statusLabel.Text = ok and "Changes reverted." or ("Revert failed: " .. tostring(record))
	end
end)

historyButton.Activated:Connect(function()
	local ok, records = pcall(request, "GET", "/history")
	if not ok then
		statusLabel.Text = "History failed: " .. tostring(records)
		return
	end
	local lines = { "Recent operations:" }
	for _, record in ipairs(records) do
		table.insert(lines, record.id .. "  " .. record.status .. "  " .. record.task)
	end
	resultBox.Text = table.concat(lines, "\n")
end)

loadOperationButton.Activated:Connect(function()
	local ok, record = pcall(request, "GET", "/operations/" .. operationIdBox.Text)
	if not ok then
		statusLabel.Text = "Load failed: " .. tostring(record)
		return
	end
	currentOperationId = record.id
	statusLabel.Text = "Loaded operation: " .. record.id
	resultBox.Text = formatFindings(record)
	richDiff.Text = colorizeDiff(record.diff)
end)

task.spawn(function()
	local ok = pcall(request, "GET", "/history")
	if ok and token then
		statusLabel.Text = "Connected to local assistant."
	end
end)
