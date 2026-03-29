import java.util.Scanner;

public class DisplayDifferentDataTypes {
    public static void main(String[] args) {
        
        Scanner scanner = new Scanner(System.in);
        
        
        System.out.print("Enter a number: ");
        
        
        double number = scanner.nextDouble();
        
        
        int intValue = (int) number;  
        char charValue = (char) intValue;  
        float floatValue = (float) number;  
        
        
        System.out.println("Entered as int: " + intValue);
        System.out.println("Entered as char: " + charValue);
        System.out.println("Entered as float: " + floatValue);
        System.out.println("Entered as double: " + number);
        
        
        scanner.close();
    }
}