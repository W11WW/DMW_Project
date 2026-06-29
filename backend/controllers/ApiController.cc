#include "ApiController.h"

void ApiController::asyncHandleHttpRequest(const HttpRequestPtr& req, std::function<void (const HttpResponsePtr&)> &&callback)
{
    Json::Value ret;
    ret["message"] = "Hello from Drogon C++ backend!";
    ret["status"] = "success";
    
    auto resp = HttpResponse::newHttpJsonResponse(ret);
    callback(resp);
}