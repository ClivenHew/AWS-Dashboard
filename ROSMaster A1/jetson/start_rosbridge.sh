#!/bin/bash
# Starts rosbridge so the dashboard can reach the ROSMASTER's ROS 2 topics over Tailscale.
# Copy to ~/start_rosbridge.sh on the Jetson and run: chmod +x ~/start_rosbridge.sh
# See README.md in this folder.

# Change this to the workspace line from: grep source ~/start_ackman.sh
WORKSPACE=/home/jetson/yahboomcar_ros2_ws/yahboomcar_ws/install/setup.bash

# Tailscale address of this Jetson (check with: tailscale ip -4)
TAILSCALE_IP=100.104.187.39

source /opt/ros/humble/setup.bash
source "$WORKSPACE"
export ROS_DOMAIN_ID=62

exec ros2 launch rosbridge_server rosbridge_websocket_launch.xml \
    address:=$TAILSCALE_IP port:=9090
