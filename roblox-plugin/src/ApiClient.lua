local HttpService = game:GetService("HttpService")

local ApiClient = {}
ApiClient.__index = ApiClient

function ApiClient.new(baseUrl, token)
	return setmetatable({
		baseUrl = baseUrl,
		token = token,
	}, ApiClient)
end

function ApiClient:setToken(token)
	self.token = token
end

function ApiClient:request(method, path, body)
	local headers = { ["Content-Type"] = "application/json" }
	if self.token then
		headers.Authorization = "Bearer " .. self.token
	end
	local response = HttpService:RequestAsync({
		Url = self.baseUrl .. path,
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

return ApiClient
