import time
import unittest
from unittest.mock import patch, Mock

from bobby_engine import home_action, Turn
from home.controller import run, requests_for
from test_turns import assistant


class HomeVoice(unittest.TestCase):
    def test_complete_commands_only(self):
        for phrase in ["Turn on the fan.", "Hey Bobby, turn the fan on for 12 hours!",
                       "Please switch on the fan", "Can you turn on the fan please?"]:
            self.assertEqual(home_action(phrase), "fan-on")
        self.assertEqual(home_action("turn the fan off"), "fan-off")
        self.assertEqual(home_action("Turn off the lights."), "lights-off")
        for phrase in ["don't turn on the fan", "turn on the fan for 2 hours", "turn off all lights",
                       "turn the fan on and the lights off", "turn on the heat", "why turn on the fan", "stop"]:
            self.assertIsNone(home_action(phrase))

    @patch("bobby_engine.home_control", return_value="ok")
    def test_only_fresh_wake(self, relay):
        a=assistant()
        a._deliver=Mock()
        phrase="turn on the fan"
        a._handle_prompt(phrase)
        a._handle_prompt(phrase,Turn(True),wake=True)
        a.qa_mode=True
        a._handle_prompt(phrase,wake=True)
        a.qa_mode=False
        a.muted=True
        a._handle_prompt(phrase,wake=True)
        a.muted=False
        relay.assert_not_called()
        a._handle_prompt(phrase,wake=True)
        relay.assert_called_once_with("fan-on",a.turn.cancel)
        self.assertIn("twelve hours",a.on_response.call_args.args[0]["spoken"])
        a.ask_gemini.assert_not_called()
        relay.return_value="unknown"
        a._handle_prompt(phrase,wake=True)
        self.assertIn("couldn't confirm",a.on_response.call_args.args[0]["spoken"])


class Controller(unittest.TestCase):
    def setUp(self):
        self.fan=dict(id="thermo",type="ThermostatDevice",displayName="Fan",parentIds=["hall"])
        self.lamp=dict(id="light",type="GoogleLightDevice",displayName="Light",parentIds=["room"])
        self.config=dict(fan=self.fan,lights=[self.lamp])
        self.resources=[dict(self.fan,supportedTraits=["ThermostatFanControl"]),dict(self.lamp,supportedTraits=["OnOff"])]
        self.writes=[]
        self.state=dict(maxTimerDuration=604800,userRequestedFanRunning=False)
        self.light=False

    def invoke(self,method,**body):
        if method=="list_home_resources":
            self.assertNotIn("filter", body)
            return dict(resources=self.resources)
        if method=="list_home_states":
            return dict(states=[
                dict(id="thermo",resourceConnectivityState="ONLINE",traits=dict(
                    ThermostatFanControl=dict(connectivityState="ONLINE",state=self.state))),
                dict(id="light",resourceConnectivityState="ONLINE",traits=dict(OnOff=dict(state=dict(onOff=self.light))))])
        self.assertEqual(method,"run_home_actions")
        self.writes.append(body)
        item,=body["homeActionRequests"]
        if item["id"]=="thermo":
            self.state.update(userRequestedFanRunning="durationSeconds" in item["parameters"],
                              timerDuration=43200,timerEnd=time.time()+43200)
        else:
            self.light=item["command"]=="OnOff.On"
        return dict(homeActionResponses=[dict(id=item["id"],response={})])

    def test_outside_lights_require_explicit_room(self):
        lamp=dict(self.lamp,id="extra",parentIds=["hall"],alias="front_hall")
        self.config["outside"]=[lamp]
        self.resources.extend([dict(lamp,supportedTraits=["OnOff"]),dict(id="hall",type="Room",displayName="Front Hall")])
        for phrase,target in [("turn on the front hall lights","extra"),("turn off the lights","light")]:
            result=requests_for(self.config,home_action(phrase),self.resources)
            self.assertEqual([item["id"] for item in result],[target])
        with self.assertRaises(ValueError):
            requests_for(self.config,"lights-on:kitchen",self.resources)

    def test_exact_commands_with_readback(self):
        for op in ["fan-on","fan-off","lights-on","lights-off"]:
            self.assertEqual(run(self.config,op,self.invoke,lambda:True),"ok")
        first,second,third,fourth=[d["homeActionRequests"][0] for d in self.writes]
        self.assertEqual(first,dict(id="thermo",type="ThermostatDevice",
            command="ThermostatFanControl.TurnOnThermostatFan",
            parameters=dict(durationSeconds=43200,initiatedBy="HVAC_ACTOR_METHOD_REMOTE")))
        self.assertEqual(second["command"],"ThermostatFanControl.TurnOffThermostatFan")
        self.assertNotIn("durationSeconds",second["parameters"])
        self.assertEqual([third["command"],fourth["command"]],["OnOff.On","OnOff.Off"])

    def test_no_writes_on_check_stale_or_moved(self):
        self.assertEqual(run(self.config,"check",self.invoke,lambda:True),"ready")
        self.assertEqual(run(self.config,"fan-on",self.invoke,lambda:False),"cancelled")
        self.assertEqual(run(self.config,"set-temperature",self.invoke,lambda:True),"blocked")
        self.state["maxTimerDuration"]=3600
        self.assertEqual(run(self.config,"fan-on",self.invoke,lambda:True),"offline")
        self.resources[0]["parentIds"]=["other"]
        with self.assertRaises(ValueError):
            run(self.config,"fan-on",self.invoke,lambda:True)
        self.assertFalse(self.writes)
