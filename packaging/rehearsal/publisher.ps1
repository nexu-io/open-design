function Confirm-Publisher([string]$Actual, [string]$Expected) {
    if ([string]::IsNullOrWhiteSpace($Expected) -or $Actual -cne $Expected) {
        throw 'Windows certificate does not match the reviewed publisher'
    }
}
